
/// <reference types="https://deno.land/x/deno/cli/runtime/main.d.ts" />
import { serveFile } from "https://deno.land/std@0.224.0/http/file_server.ts";
import { GoogleGenAI, type GenerateContentResponse, type Part } from "npm:@google/genai@^1.0.1";

// --- OpenAI Types ---
interface OpenAiMessageContentPartText {
  type: 'text';
  text: string;
}
interface OpenAiMessageContentPartImage {
  type: 'image_url';
  image_url: {
    url: string;
    detail?: 'low' | 'high' | 'auto';
  };
}
type OpenAiMessageContentPart = OpenAiMessageContentPartText | OpenAiMessageContentPartImage;

interface OpenAiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | Array<OpenAiMessageContentPart>;
}

// --- OpenAI API Call Logic ---
async function handleOpenAiRequest(params: any) {
  const { prompt, modelId, systemInstruction, imagePart } = params;
  // For local/custom models, API key might not be needed. Default to a common placeholder.
  const apiKey = Deno.env.get("OPENAI_API_KEY") || "ollama";
  const baseUrl = Deno.env.get("OPENAI_API_BASE_URL");

  if (!baseUrl) {
    throw new Error("The OPENAI_API_BASE_URL environment variable is not set in your Vercel project.");
  }

  const messages: OpenAiChatMessage[] = [];

  if (systemInstruction) {
    messages.push({ role: 'system', content: systemInstruction });
  }

  let userMessageContent: string | Array<OpenAiMessageContentPart>;
  if (imagePart?.data) {
    userMessageContent = [
      { type: 'text', text: prompt },
      {
        type: 'image_url',
        image_url: { url: `data:${imagePart.mimeType};base64,${imagePart.data}` },
      },
    ];
  } else {
    userMessageContent = prompt;
  }
  messages.push({ role: 'user', content: userMessageContent });

  const requestBody = {
    model: modelId,
    messages: messages,
  };

  const response = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({ error: { message: response.statusText } }));
    const errorMessage = errorBody?.error?.message || `Request failed with status: ${response.status}`;
    let errorType = "OpenAI API error";
    if (response.status === 401 || response.status === 403) errorType = "API key invalid or permission denied";
    else if (response.status === 429) errorType = "Quota exceeded";
    const err = new Error(errorMessage);
    (err as any).cause = errorType;
    throw err;
  }

  const data = await response.json();

  if (!data.choices || data.choices.length === 0 || !data.choices[0].message?.content) {
    throw new Error("AI response format is invalid.");
  }

  return { text: data.choices[0].message.content };
}


// --- Gemini API Call Logic ---
async function handleGeminiRequest(params: any) {
    const { prompt, modelName, systemInstruction, imagePart, thinkingConfig } = params;
    const apiKey = Deno.env.get("API_KEY");

    if (!apiKey) {
        throw new Error("The API_KEY environment variable is not set in your Vercel project.");
    }

    const genAI = new GoogleGenAI({ apiKey });
    const configForApi: {
      systemInstruction?: string;
      thinkingConfig?: { thinkingBudget: number };
    } = {};

    if (systemInstruction) configForApi.systemInstruction = systemInstruction;
    if (thinkingConfig) configForApi.thinkingConfig = thinkingConfig;

    const textPart: Part = { text: prompt };
    let requestContents: string | { parts: Part[] };

    if (imagePart) {
      const geminiImagePart = { inlineData: { mimeType: imagePart.inlineData.mimeType, data: imagePart.inlineData.data }};
      requestContents = { parts: [geminiImagePart, textPart] };
    } else {
      requestContents = prompt;
    }
    
    try {
        const response: GenerateContentResponse = await genAI.models.generateContent({
          model: modelName,
          contents: requestContents,
          config: Object.keys(configForApi).length > 0 ? configForApi : undefined,
        });
        return { text: response.text };
    } catch(error) {
        let errorType = "Unknown AI error";
        if (error.message.includes('API key not valid') || error.message.includes('API_KEY_INVALID') || error.message.includes('permission-denied')) {
            errorType = "API key invalid or permission denied";
        } else if (error.message.includes('Quota exceeded')) {
            errorType = "Quota exceeded";
        }
        const err = new Error(error.message);
        (err as any).cause = errorType;
        throw err;
    }
}


// --- Main Server Handler (Vercel Entrypoint) ---
export default async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const pathname = url.pathname;

  // API Route for AI generation
  if (req.method === "POST" && pathname === "/api/generate") {
    try {
      const body = await req.json();
      const { apiProvider, ...params } = body;

      let responsePayload;
      if (apiProvider === 'gemini') {
        responsePayload = await handleGeminiRequest(params);
      } else if (apiProvider === 'openai') {
        responsePayload = await handleOpenAiRequest(params);
      } else {
        return new Response(JSON.stringify({ error: "Invalid API provider specified." }), { 
            status: 400, 
            headers: { "Content-Type": "application/json" } 
        });
      }
      return new Response(JSON.stringify(responsePayload), {
        headers: { "Content-Type": "application/json" },
      });
    } catch (e) {
      console.error("API handler error:", e);
      return new Response(JSON.stringify({ error: e.message, type: e.cause }), { 
        status: 500,
        headers: { "Content-Type": "application/json" } 
      });
    }
  }

  // Serve static files
  try {
    const path = pathname === "/" ? "/index.html" : pathname;
    return await serveFile(req, `.${path}`);
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) {
      // For Single Page Applications (SPA), serve the index.html for any path that is not a file.
      // This allows client-side routing to take over.
      return await serveFile(req, "./index.html");
    }
    console.error("Static file serving error:", e);
    return new Response("Internal Server Error", { status: 500 });
  }
}
