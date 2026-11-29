import { generateSyntheticDataset, SYNTHETIC_ORDER_COUNT, SYNTHETIC_SEED } from './syntheticData.ts';
import { getDefaultModelPath, saveModelArtifact, trainAllModels } from './mlEngine.ts';

console.log(`Generating ${SYNTHETIC_ORDER_COUNT} synthetic orders (seed=${SYNTHETIC_SEED})...`);
const records = generateSyntheticDataset(SYNTHETIC_ORDER_COUNT, SYNTHETIC_SEED);

console.log('Training Checkout & Dispatch models (Logistic Regression + Calibrated GBDT)...');
const start = Date.now();
const artifact = trainAllModels(records, SYNTHETIC_SEED);
const outPath = saveModelArtifact(artifact, getDefaultModelPath());
const elapsed = ((Date.now() - start) / 1000).toFixed(2);

console.log(`Training complete in ${elapsed}s. Saved to ${outPath}`);
console.log('Checkout GBDT Test Metrics:', artifact.checkout.report.gbdt_main);
console.log('Dispatch GBDT Test Metrics:', artifact.dispatch.report.gbdt_main);
