import { getDb, seedDatabaseWithSyntheticData } from './db.ts';
import { generateSyntheticDataset, SYNTHETIC_ORDER_COUNT, SYNTHETIC_SEED } from './syntheticData.ts';
import { getDefaultModelPath, loadModelArtifact, saveModelArtifact, trainAllModels } from './mlEngine.ts';

const db = getDb();
const records = generateSyntheticDataset(SYNTHETIC_ORDER_COUNT, SYNTHETIC_SEED);
let artifact = loadModelArtifact();
if (!artifact) {
  artifact = trainAllModels(records, SYNTHETIC_SEED);
  saveModelArtifact(artifact, getDefaultModelPath());
}

const result = seedDatabaseWithSyntheticData(db, artifact, records, true);
console.log(`Reseeded SafeDrop SQLite DB: ${result.insertedOrders} orders, ${result.insertedCustomers} customers.`);
