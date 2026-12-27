import { runSearchWorker, type WorkerScope } from '@uttt/core';
import { loadModel } from './models';

runSearchWorker(self as unknown as WorkerScope, loadModel);
