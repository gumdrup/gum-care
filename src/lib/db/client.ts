import { MongoClient, type Db } from "mongodb";
import { getMongoDbName, getMongoUri } from "@/lib/env";
import { ensureIndexes } from "./indexes";

declare global {
  var __gumdrupMongoClientPromise: Promise<MongoClient> | undefined;
}

let productionClientPromise: Promise<MongoClient> | undefined;

export function getMongoClient(): Promise<MongoClient> {
  if (process.env.NODE_ENV === "development") {
    if (!globalThis.__gumdrupMongoClientPromise) {
      const client = new MongoClient(getMongoUri(), {
        maxPoolSize: 10,
      });
      globalThis.__gumdrupMongoClientPromise = client.connect();
    }
    return globalThis.__gumdrupMongoClientPromise;
  }

  if (!productionClientPromise) {
    const client = new MongoClient(getMongoUri(), {
      maxPoolSize: 10,
    });
    productionClientPromise = client.connect();
  }
  return productionClientPromise;
}

export async function getDb(): Promise<Db> {
  const client = await getMongoClient();
  const db = client.db(getMongoDbName());
  await ensureIndexes(db);
  return db;
}
