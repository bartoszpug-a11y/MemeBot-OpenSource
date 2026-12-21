import { EventEmitter } from 'node:events';
import type { WsMessage } from './types.js';

class Bus extends EventEmitter {
  publish(msg: WsMessage) {
    this.emit('ws', msg);
  }
}
export const bus = new Bus();
bus.setMaxListeners(100);
