/**
 * Queue limits accessor kept separate to avoid circular imports (queue.js ↔ options.js).
 */

import { DOCUMENT_QUEUE_LIMITS } from "./options.js";

export function documentQueueLimits() {
  return DOCUMENT_QUEUE_LIMITS;
}
