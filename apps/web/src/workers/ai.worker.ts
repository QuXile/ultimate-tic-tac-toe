import { ruleById, runAIWorker, type WorkerScope } from '@uttt/core';
import { loadModel } from './models';

runAIWorker(self as unknown as WorkerScope, ruleById, loadModel);
