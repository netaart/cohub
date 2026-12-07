import type { PGlite } from "@electric-sql/pglite";

export declare const migrationTags: readonly string[];
export declare function migrationSql(tag: string): string;
export declare function createTestDatabase(options?: { before?: string }): Promise<PGlite>;
export declare function createBlankTestDatabase(): Promise<PGlite>;
export type { PGlite };
