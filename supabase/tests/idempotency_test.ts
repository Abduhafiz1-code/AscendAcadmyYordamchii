import { assertEquals } from "jsr:@std/assert@1";
import { Db } from "../functions/_shared/db.ts";

interface UpdateRow {
  update_id: number;
  status: string;
  claimed_at: string | null;
  created_at: string;
  attempts: number;
  failed_at?: string | null;
  last_error?: string | null;
}

class FakeQuery {
  private filters: [string, unknown][] = [];
  constructor(
    private rows: Map<number, UpdateRow>,
    private kind: "select" | "update",
    private patch: Partial<UpdateRow> = {},
  ) {}
  eq(column: string, value: unknown): this {
    this.filters.push([column, value]);
    return this;
  }
  select(): this {
    return this;
  }
  private matches(row: UpdateRow): boolean {
    return this.filters.every(([column, value]) => (row as unknown as Record<string, unknown>)[column] === value);
  }
  private matched(): UpdateRow[] {
    return [...this.rows.values()].filter((row) => this.matches(row));
  }
  maybeSingle(): Promise<{ data: UpdateRow | null; error: null }> {
    return Promise.resolve({ data: this.matched()[0] ?? null, error: null });
  }
  then<T>(resolve: (value: { data: UpdateRow[]; error: null }) => T): Promise<T> {
    if (this.kind === "update") {
      const hits = this.matched();
      for (const row of hits) Object.assign(row, this.patch);
      return Promise.resolve({ data: hits, error: null }).then(resolve);
    }
    return Promise.resolve({ data: this.matched(), error: null }).then(resolve);
  }
}

class FakeClient {
  rows = new Map<number, UpdateRow>();
  from(table: string) {
    if (table !== "processed_updates") throw new Error(`kutilmagan jadval: ${table}`);
    const rows = this.rows;
    return {
      insert(input: UpdateRow) {
        if (rows.has(input.update_id)) {
          return Promise.resolve({ error: { code: "23505", message: "duplicate key" } });
        }
        rows.set(input.update_id, {
          ...input,
          created_at: input.created_at ?? new Date().toISOString(),
        });
        return Promise.resolve({ error: null });
      },
      select() {
        return new FakeQuery(rows, "select");
      },
      update(patch: Partial<UpdateRow>) {
        return new FakeQuery(rows, "update", patch);
      },
    };
  }
}

Deno.test("idempotency: bir xil update ikkinchi marta qayta ishlanmaydi", async () => {
  const client = new FakeClient();
  const db = new Db(client as never);
  assertEquals(await db.claimUpdate(1001), "fresh");
  assertEquals(await db.claimUpdate(1001), "duplicate", "processing holatda dublikat");
  await db.finishUpdate(1001);
  assertEquals(await db.claimUpdate(1001), "duplicate", "done holatda dublikat");
  assertEquals(await db.claimUpdate(1002), "fresh", "boshqa update yangi");
  assertEquals(client.rows.get(1001)?.status, "done");
});

Deno.test("idempotency: failed update qayta olinmaydi", async () => {
  const client = new FakeClient();
  const db = new Db(client as never);
  assertEquals(await db.claimUpdate(2001), "fresh");
  await db.failUpdate(2001, "xato");
  assertEquals(client.rows.get(2001)?.status, "failed");
  assertEquals(await db.claimUpdate(2001), "duplicate");
});

Deno.test("idempotency: eskirgan processing qayta olinadi, 3 urinishdan keyin failed", async () => {
  const client = new FakeClient();
  const db = new Db(client as never);
  const stale = new Date(Date.now() - 5 * 60_000).toISOString();
  client.rows.set(3001, {
    update_id: 3001,
    status: "processing",
    claimed_at: stale,
    created_at: stale,
    attempts: 1,
  });
  assertEquals(await db.claimUpdate(3001, 3), "fresh", "3 daqiqadan eski processing qayta olinadi");
  assertEquals(client.rows.get(3001)?.attempts, 2);

  client.rows.set(3001, {
    update_id: 3001,
    status: "processing",
    claimed_at: stale,
    created_at: stale,
    attempts: 3,
  });
  assertEquals(await db.claimUpdate(3001, 3), "failed", "urinishlar tugagach failed");
  assertEquals(client.rows.get(3001)?.status, "failed");
});
