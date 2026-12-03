export { OverloadCampaign } from './campaign.js';
export { SenderRotation } from './rotation.js';
export { reactionEmitter, sendDeleteEmitter, editChurnEmitter, getEmitter } from './emitters.js';
export { MetricsCollector, campaigns, events } from './metrics.js';
export type {
  EmitterType, RateTier, CampaignConfig, EmitResult,
  EmitterFn, CampaignStatus, SocketSlot,
} from './types.js';
export { RATE_HZ } from './types.js';
