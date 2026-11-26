/**
 * Builds CLI instructions for LumoClient.
 *
 * Instructions are injected by LumoClient at the last moment,
 * not persisted in the conversation store.
 */

import { getCliInstructionsConfig } from "../app/config.js";
import { interpolateTemplate } from "../app/template.js";

/**
 * Build effective instructions for CLI using template system.
 */
export function buildCliInstructions(): string | undefined {
  return interpolateTemplate(getCliInstructionsConfig().template, {});
}
