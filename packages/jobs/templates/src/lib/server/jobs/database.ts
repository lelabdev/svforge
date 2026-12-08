type Database = typeof import('#lib/server/db/index.js').db;

let configuredDb: Database | undefined;

/** Configure the jobs backend for a standalone runtime such as the worker. */
export function configureJobsDb(db: Database): void {
	configuredDb = db;
}

/** Use an explicitly configured connection or lazily fall back to the web app DB. */
export async function getJobsDb(): Promise<Database> {
	if (configuredDb) return configuredDb;
	const { db } = await import('#lib/server/db/index.js');
	return db;
}
