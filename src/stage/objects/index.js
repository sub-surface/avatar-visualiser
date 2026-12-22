/** Builders by id. Each takes the Kit and returns { group, update({time, frame, state, react}) }. */
import { blob, bust, disc, star, vinyl } from './sculpture.js';
import * as hardware from './hardware.js';

export const BUILDERS = { disc, vinyl, star, blob, bust, ...hardware };
