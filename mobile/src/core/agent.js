// One chat turn, from the phone to a provider (direct) or to the paired
// Ultron desktop (remote). Emits incremental events so the UI can stream.
import { chatDirect } from './direct.js';
import { remoteChat } from './remote.js';
import { availableModels, providerKeyName, resolveModel } from './providers.js';
import { platformName } from './util.js';

const STYLE_HINTS = {
  concise: 'Answer directly. Prefer short paragraphs, lists for steps and fenced code blocks with a language tag. No filler.',
  explanatory: 'Explain the reasoning and trade-offs before the answer, then give a clear recommendation.',
  formal: 'Use a formal, precise tone. Define uncommon terms the first time.',
  friendly: 'Use a warm, conversational tone while staying accurate and specific.',
};

export function buildSystemPrompt(settings) {
  const lines = [
    'You are Ultron, a capable, direct assistant running inside the Ultron mobile app.',
    'Think before answering, be honest about uncertainty, and never invent file or web content you cannot see.',
    `Current date: ${new Date().toISOString().slice(0, 10)}`,
    `Device: ${platformName()} mobile app`,
  ];
  if (settings.mode === 'remote') {
    lines.push('You are connected to the user\'s Ultron desktop. Workspace tools may be available through the bridge. If a tool is refused, explain what the user must change on the desktop instead of retrying it.');
  } else {
    lines.push('You are running on the phone with no workspace or shell tools. Do not claim to read files, run commands or browse unless the user pasted the content.');
  }
  lines.push(`Style: ${STYLE_HINTS.explanatory}`);
  const facts = (settings.memory || []).map((fact) => String(fact.text || fact).trim()).filter(Boolean);
  if (facts.length) {
    lines.push([
      'Persistent facts about the user (use them, do not recite them unless asked):',
      ...facts.map((fact) => `- ${fact}`),
    ].join('\n'));
  }
  if (settings.customInstructions) lines.push(String(settings.customInstructions));
  return lines.join('\n\n');
}

export async function keyPresence(settings, keyStore) {
  const keys = {};
  for (const name of ['gemini', 'openrouter', 'nvidia']) {
    keys[name] = await keyStore.has(name);
  }
  for (const provider of settings.customProviders || []) {
    keys[`provider:${provider.id}`] = await keyStore.has(`provider:${provider.id}`);
  }
  return keys;
}

export async function chooseModel({ settings, keyStore, requested = '' }) {
  const keys = await keyPresence(settings, keyStore);
  const models = availableModels({ keys, customProviders: settings.customProviders || [] });
  if (requested && models.some((model) => model.id === requested)) return { model: requested, models, keys };
  if (requested) return { model: requested, models, keys };
  return { model: models[0] ? models[0].id : '', models, keys };
}

function remoteMessages(messages) {
  return messages
    .filter((message) => message.role === 'user' || message.role === 'assistant')
    .map((message) => {
      const notes = [];
      for (const attachment of message.attachments || []) {
        if (attachment.kind === 'image') {
          notes.push(`[Image "${attachment.name}" is attached on the phone but is not transferred to the desktop bridge in this version.]`);
        } else if (attachment.kind === 'text') {
          notes.push(`[Attached file: ${attachment.name}]\n\`\`\`\n${String(attachment.text || '').slice(0, 60000)}\n\`\`\``);
        }
      }
      return {
        role: message.role,
        content: [message.content, ...notes].filter(Boolean).join('\n\n'),
      };
    })
    .filter((message) => message.content);
}

export async function runTurn({
  settings,
  keyStore,
  messages,
  model,
  session,
  signal,
  onEvent = () => {},
}) {
  if (!messages.length) throw new Error('There is nothing to send yet.');
  if (settings.mode === 'remote') {
    if (!settings.bridge.url || !settings.bridge.token) {
      throw new Error('Pair this phone with your Ultron desktop in Settings → Connection, or switch to direct mode.');
    }
    if (session?.incognito) {
      throw new Error('Incognito chats stay on the phone and cannot use the desktop bridge.');
    }
    return remoteChat({
      settings,
      messages: remoteMessages(messages),
      model: model || undefined,
      session,
      signal,
      onEvent,
      save: settings.bridge.saveOnDesktop !== false,
    });
  }

  const chosen = await chooseModel({ settings, keyStore, requested: model || settings.model });
  if (!chosen.model) {
    throw new Error('Add a provider key in Settings → Providers, then pick a model.');
  }
  const resolved = resolveModel(chosen.model, settings.customProviders || []);
  if (!resolved) throw new Error(`No provider matches model "${chosen.model}". Pick another model in Settings → Models.`);
  const keyName = providerKeyName(resolved.provider);
  if (!(await keyStore.has(keyName))) {
    throw new Error(`No API key stored for ${resolved.provider.name}. Add one in Settings → Providers.`);
  }
  onEvent({ type: 'resolved', model: chosen.model });
  const output = await chatDirect({
    messages,
    model: chosen.model,
    system: buildSystemPrompt(settings),
    settings,
    keyStore,
    signal,
    onEvent,
  });
  return output;
}
