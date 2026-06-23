import OpenAI from "openai";

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_call_id?: string;
  tool_calls?: OpenAI.Chat.Completions.ChatCompletionMessageToolCall[];
}

export interface LlmResponse {
  message: ChatMessage;
  tokensUsed: number;
}

export interface LlmProvider {
  chat(messages: ChatMessage[], tools: OpenAI.Chat.Completions.ChatCompletionTool[]): Promise<LlmResponse>;
}

function estimateTokens(text: string) {
  return Math.ceil(text.length / 4);
}

function toProviderMessages(messages: ChatMessage[]): OpenAI.Chat.Completions.ChatCompletionMessageParam[] {
  return messages.map((message) => {
    if (message.role === "tool") {
      return {
        role: "tool",
        content: message.content,
        tool_call_id: message.tool_call_id ?? "",
      };
    }
    if (message.role === "assistant") {
      return {
        role: "assistant",
        content: message.content,
        tool_calls: message.tool_calls,
      };
    }
    return {
      role: message.role,
      content: message.content,
    };
  });
}

export class OllamaProvider implements LlmProvider {
  constructor(
    private readonly baseUrl = process.env.OLLAMA_BASE_URL ?? "http://localhost:11434",
    private readonly model = process.env.OLLAMA_MODEL ?? "llama3.2"
  ) {}

  async chat(messages: ChatMessage[], tools: OpenAI.Chat.Completions.ChatCompletionTool[]): Promise<LlmResponse> {
    const response = await fetch(`${this.baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: this.model,
        messages: toProviderMessages(messages),
        tools: tools.length > 0 ? tools : undefined,
        stream: false,
      }),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Ollama error: ${text}`);
    }

    const data = (await response.json()) as {
      message: {
        role: "assistant";
        content: string;
        tool_calls?: OpenAI.Chat.Completions.ChatCompletionMessageToolCall[];
      };
    };

    const content = data.message.content ?? "";
    return {
      message: {
        role: "assistant",
        content,
        tool_calls: data.message.tool_calls,
      },
      tokensUsed: estimateTokens(content + JSON.stringify(messages)),
    };
  }
}

export class GroqProvider implements LlmProvider {
  private client: OpenAI;

  constructor() {
    this.client = new OpenAI({
      apiKey: process.env.GROQ_API_KEY,
      baseURL: "https://api.groq.com/openai/v1",
    });
  }

  async chat(messages: ChatMessage[], tools: OpenAI.Chat.Completions.ChatCompletionTool[]): Promise<LlmResponse> {
    const response = await this.client.chat.completions.create({
      model: process.env.GROQ_MODEL ?? "llama-3.3-70b-versatile",
      messages: toProviderMessages(messages),
      tools: tools.length > 0 ? tools : undefined,
    });

    const choice = response.choices[0]?.message;
    if (!choice) {
      throw new Error("No response from Groq");
    }

    return {
      message: {
        role: "assistant",
        content: choice.content ?? "",
        tool_calls: choice.tool_calls,
      },
      tokensUsed: response.usage?.total_tokens ?? estimateTokens(choice.content ?? ""),
    };
  }
}

export function createLlmProvider(): LlmProvider {
  const provider = process.env.LLM_PROVIDER ?? "groq";
  if (provider === "groq") {
    if (!process.env.GROQ_API_KEY) {
      throw new Error("GROQ_API_KEY is required when LLM_PROVIDER=groq");
    }
    return new GroqProvider();
  }
  return new OllamaProvider();
}
