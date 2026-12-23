# Connecting an AI provider to Dave

**Start with one provider.** Dave works with model APIs. A chat subscription or a personal chat login alone does not configure the server. Check your [OpenAI API balance](https://platform.openai.com/settings/organization/billing/overview) and [limits](https://platform.openai.com/settings/organization/limits) separately from [ChatGPT billing](https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform). Selecting a provider does not import your conversations from another app.

## Example · Connect Meta Muse

1. Open [Meta’s Model API dashboard](https://dev.meta.ai/) and check whether you have API access. If you decide to issue a key, use a project dedicated to Dave and check its pricing and limits. The [Meta quickstart](https://dev.meta.ai/docs/cookbook/quickstart-chat-completions) calls the key `MODEL_API_KEY`. Dave uses the distinct variable name `META_API_KEY`.
2. Open your existing Dave web service in [Render](https://dashboard.render.com/). Under **Environment**, edit the environment variables. Add `META_API_KEY` with the private key as its value. Add `DAVE_MUSE_MODEL` with a model ID you can use, such as `muse-spark-1.3`. Keep all other variables intact. Never enter a key in Dave chat, a screenshot, the source code or a GitHub issue.
3. When ready for a service restart, use [Save and deploy](https://render.com/docs/configure-environment-variables). Wait until Render reports **Live**. Refresh Dave, open **Settings → Apps → AI provider**, select **Meta Muse** and press **Use provider**. The header shows the active choice.
4. The menu checks whether settings are present. It does not check payment status or send a test request. For a first live test, check the cost, start a new chat with Memory and Search off and disable any private custom instructions. Ask “Why do clouds form?” A successful model reply shows **Dave · Meta Muse**. Simple math and greetings may be handled locally.

## Choose a different service

Repeat the same steps with the matching pair below. Use the exact model ID shown by the provider for your API project, including version suffixes. Choose a model that supports the linked interface.

| API and instructions | Secret in Render | Model ID variable |
| --- | --- | --- |
| [OpenAI GPT](https://developers.openai.com/api/docs/quickstart) | `OPENAI_API_KEY` | `DAVE_OPENAI_MODEL` |
| [Anthropic Claude](https://platform.claude.com/docs/en/get-started) | `ANTHROPIC_API_KEY` | `DAVE_CLAUDE_MODEL` |
| [Meta Muse](https://dev.meta.ai/docs/cookbook/quickstart-chat-completions) | `META_API_KEY` | `DAVE_MUSE_MODEL` |
| [Google Gemini](https://ai.google.dev/gemini-api/docs/api-key) | `GEMINI_API_KEY` | `DAVE_GEMINI_MODEL` |
| [Mistral](https://docs.mistral.ai/inference/conversations/chat-completion) | `MISTRAL_API_KEY` | `DAVE_MISTRAL_MODEL` |
| [DeepSeek](https://api-docs.deepseek.com/) | `DEEPSEEK_API_KEY` | `DAVE_DEEPSEEK_MODEL` |
| [Grok](https://docs.grok.com/developers/rest-api-reference/inference/chat-completions) | `XAI_API_KEY` | `DAVE_GROK_MODEL` |
| [Groq](https://console.groq.com/docs/openai) | `GROQ_API_KEY` | `DAVE_GROQ_MODEL` |
| [OpenRouter](https://openrouter.ai/docs/quickstart) | `OPENROUTER_API_KEY` | `DAVE_OPENROUTER_MODEL` plus `DAVE_OPENROUTER_HOST` |
| [Ollama](https://docs.ollama.com/api/openai-chat-completions) | None | `DAVE_OLLAMA_MODEL` |

OpenRouter needs a [specific host slug](https://openrouter.ai/docs/guides/routing/provider-selection) and model. Dave disables fallback to other hosts. Ollama must run on the same machine as the Dave server at loopback port 11434 with a local model already installed. The hosted service cannot use Ollama on your laptop.

## What changes when you switch

- Dave saves the selection for your account in that browser. It sends general questions to one selected provider. Chat history stays visible to you, while each provider receives up to six recent completed turns from its own conversation context. Legacy history belongs to the OpenAI context. Switching clears Search and Memory and stops the active voice conversation. Enabled custom instructions still apply.
- Browser voice uses the chosen text provider for general questions. Your browser may process speech. OpenAI Realtime and sourced web search require OpenAI. Other providers have a separate opt-in Wikipedia lookup. Private workspace actions still need confirmation. Native lock-screen commands and telephone integrations are separate.
- Server keys and quotas are shared by signed-in users. Keep invite controls enabled and use provider spending controls. **Basic tools only** skips model requests for chat and browser voice. To disable a service for everyone, remove its configuration from the server and redeploy.
- **Setup needed** means variables are missing. A rejected key, unavailable model or usage limit requires checking the corresponding provider’s console. Dave does not automatically retry a failed request with a different provider.
