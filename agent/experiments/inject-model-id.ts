/**
 * inject-model-id.ts
 *
 * Reads the current modelId from the `before_agent_start` event context
 * and injects it into the system prompt as:
 *   Your modelId is "<modelId>"
 *
 * This runs at the start of every agent turn so the injected line always
 * reflects the model that is actually about to handle the request.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  pi.on("before_agent_start", async (event, ctx) => {
    const modelId = ctx.model?.id;

    if (!modelId) {
      // No model selected yet — leave the system prompt untouched.
      return;
    }

    const suffix = `\n\nYour modelId is "${modelId}"`;

    // Fast path: system prompt already ends with the correct modelId line.
    // Return nothing so pi knows the system prompt is unchanged — avoids
    // unnecessary cache invalidation for providers that use prompt caching.
    if (event.systemPrompt.endsWith(suffix)) return;

    // Strip any previous injection. No `m` flag — $ must match end-of-string,
    // not end-of-line, to avoid incorrectly matching an earlier line.
    const cleaned = event.systemPrompt.replace(/\n\nYour modelId is "[^"]*"$/, '');

    return {
      systemPrompt: cleaned + suffix,
    };
  });
}
