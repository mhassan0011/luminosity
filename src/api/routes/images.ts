/**
 * OpenAI-compatible /v1/images endpoints. Generation and editing run the
 * native generate_image / edit_image tools over a synthetic single-turn
 * chat; b64_json is extracted from the streamed markdown, not the persisted
 * reply. Same policy as parseImageUrl: base64 data URLs only.
 */

import { Router, type Request, type Response } from "express";
import { getEnableImageTools, getRateCapConfig } from "../../app/config.js";
import { RateCapError } from "../../lumo-client/rate-cap.js";
import { sendRateCapError } from "../error-handler.js";
import { getMetrics } from "../../app/metrics.js";
import { logger } from "../../app/logger.js";
import type { EndpointDependencies } from "../types.js";
import type { Turn } from "../../lumo-client/types.js";
import { Role } from "../../lumo-client/types.js";
import {
  extractGeneratedImages,
  parseImageUrl,
  lumoImageMarker,
} from "../../proton/image-encryption.js";
import { addToQueue, nowEpoch } from "./shared.js";

interface GenerationsRequestBody {
  prompt?: string;
  n?: number;
}

interface EditsRequestBody {
  prompt?: string;
  image?: string;
}

function invalidRequest(
  res: Response,
  status: number,
  message: string,
  param?: string,
): void {
  res.status(status).json({
    error: {
      message,
      type: "invalid_request_error",
      param: param ?? null,
      code: null,
    },
  });
}

/** One native image-tool completion; returns the raw base64 images. */
async function runImageTool(
  deps: EndpointDependencies,
  turn: Turn,
  toolSet: "generate" | "edit",
): Promise<{ images: string[] } | { error: string } | { capped: RateCapError }> {
  if (!deps.lumoClient) return { error: "Lumo client unavailable" };
  try {
    // The persisted reply keeps only markers; the bytes arrive as
    // generated-image markdown in onChunk.
    let streamed = "";
    const result = await addToQueue(deps, () =>
      deps.lumoClient!.chatWithHistory(
        [turn],
        (chunk) => {
          streamed += chunk;
        },
        {
          useNativeTools: true,
          imageToolsOverride:
            toolSet === "generate" ? ["generate_image"] : ["edit_image"],
        },
      ),
    );
    const { images } = extractGeneratedImages(streamed);
    if (images.length === 0) {
      return { error: "Lumo returned no image data" };
    }
    getMetrics()?.lumoCompletionsTotal.inc({
      tier: "auto",
      reasoning: "false",
    });
    return { images: images.map((im) => im.data) };
  } catch (error) {
    if (error instanceof RateCapError) return { capped: error };
    const message = error instanceof Error ? error.message : String(error);
    logger.warn({ error: message }, "Image tool completion failed");
    return { error: message };
  }
}

export function createImagesRouter(deps: EndpointDependencies): Router {
  const router = Router();

  router.post("/v1/images/generations", async (req: Request, res: Response) => {
    if (!getEnableImageTools()) {
      invalidRequest(res, 403, "Image tools are disabled (enableImageTools)");
      return;
    }
    const body = (req.body ?? {}) as GenerationsRequestBody;
    if (typeof body.prompt !== "string" || body.prompt.trim() === "") {
      invalidRequest(res, 400, "prompt is required", "prompt");
      return;
    }
    const n = body.n ?? 1;
    const maxN = getRateCapConfig().enabled
      ? getRateCapConfig().maxImagesPerRequest
      : 10;
    if (!Number.isInteger(n) || n < 1 || n > maxN) {
      invalidRequest(
        res,
        400,
        `n must be an integer between 1 and ${maxN} (rateCap.maxImagesPerRequest)`,
        "n",
      );
      return;
    }

    const data: Array<{
      url: string;
      b64_json: string;
      revised_prompt?: string;
    }> = [];
    // Stop calling Lumo once the client has gone away (saves the daily image budget).
    let clientGone = false;
    res.on("close", () => {
      if (!res.writableEnded) clientGone = true;
    });
    for (let i = 0; i < n; i++) {
      if (clientGone) return;
      const outcome = await runImageTool(
        deps,
        { role: Role.User, content: body.prompt },
        "generate",
      );
      if ("capped" in outcome) {
        // Return what was made so far; 429 only if nothing was.
        if (data.length > 0) break;
        sendRateCapError(res, outcome.capped);
        return;
      }
      if ("error" in outcome) {
        res.status(502).json({
          error: {
            message: outcome.error,
            type: "api_error",
            param: null,
            code: null,
          },
        });
        return;
      }
      for (const b64 of outcome.images) {
        data.push({ url: "", b64_json: b64, revised_prompt: body.prompt });
      }
    }
    res.json({ created: nowEpoch(), data });
  });

  router.post("/v1/images/edits", async (req: Request, res: Response) => {
    if (!getEnableImageTools()) {
      invalidRequest(res, 403, "Image tools are disabled (enableImageTools)");
      return;
    }
    const body = (req.body ?? {}) as EditsRequestBody;
    if (typeof body.prompt !== "string" || body.prompt.trim() === "") {
      invalidRequest(res, 400, "prompt is required", "prompt");
      return;
    }
    const parsed = parseImageUrl(body.image);
    if (!parsed.ok) {
      invalidRequest(res, 400, `image: ${parsed.reason}`, "image");
      return;
    }
    // Same shape the message converter builds: marker names the image for
    // edit_image, bytes travel in turn.images.
    const turn: Turn = {
      role: Role.User,
      content: lumoImageMarker(parsed.image.image_id, "user"),
      images: [parsed.image],
    };
    const outcome = await runImageTool(deps, turn, "edit");
    if ("capped" in outcome) {
      sendRateCapError(res, outcome.capped);
      return;
    }
    if ("error" in outcome) {
      res.status(502).json({
        error: {
          message: outcome.error,
          type: "api_error",
          param: null,
          code: null,
        },
      });
      return;
    }
    res.json({
      created: nowEpoch(),
      data: outcome.images.map((b64) => ({ url: "", b64_json: b64 })),
    });
  });

  return router;
}
