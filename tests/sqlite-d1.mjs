import { DatabaseSync } from 'node:sqlite';

// 以 Node 内置 SQLite 执行 D1 所用查询，测试不连接线上数据库。
export function createSqliteD1() {
  const database = new DatabaseSync(':memory:');
  return {
    exec(sql) { database.exec(sql); },
    prepare(sql) {
      let parameters = [];
      return {
        bind(...values) { parameters = values; return this; },
        first(column) {
          const row = database.prepare(sql).get(...parameters);
          return row === undefined ? null : column ? row[column] : row;
        },
        all() { return { results: database.prepare(sql).all(...parameters) }; },
        run() {
          const result = database.prepare(sql).run(...parameters);
          return { meta: { changes: Number(result.changes) } };
        }
      };
    },
    batch(statements) {
      database.exec('BEGIN');
      try {
        const results = statements.map(statement => statement.all());
        database.exec('COMMIT');
        return results;
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
    close() { database.close(); }
  };
}
