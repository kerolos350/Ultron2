'use strict';
// F094 View sessions and tool profiles: Chat and Code are separate execution
// surfaces. They share configuration (skills, hooks, MCP servers, providers)
// and project context, but never share a live session.

const SURFACES = ['chat', 'code'];

// Chat is conversational: it may inspect the project, search the web, ask the
// user and update shared project memory, but it cannot edit files or run shells.
const CHAT_TOOLS = ['read', 'glob', 'grep', 'websearch', 'webfetch', 'ask', 'todo', 'memory'];

const SHARED_CONFIG = {
  skills: 'custom skills are shared by Chat, Code, the desktop and the CLI',
  hooks: 'lifecycle hooks are shared by Chat, Code, the desktop and the CLI',
  mcp: 'MCP servers are shared by Chat, Code, the desktop and the CLI',
  providers: 'provider keys and model pickers are shared by every surface',
  project: 'project memory and project folders are shared inside a project',
};

const PROFILES = {
  chat: {
    view: 'chat',
    label: 'Chat',
    kind: 'conversation',
    canWrite: false,
    canRun: false,
    // A null tool list means "all tools" (Code). Chat enumerates exactly what
    // the conversational surface may call.
    tools: CHAT_TOOLS,
    description: 'Conversational surface: reads context, searches and updates project memory, but cannot edit files or run commands.',
  },
  code: {
    view: 'code',
    label: 'Code',
    kind: 'execution',
    canWrite: true,
    canRun: true,
    tools: null,
    description: 'Execution surface: the full coding toolset, including file edits, shell commands and subagents.',
  },
};

function normalizeView(view) {
  const value = String(view || '').toLowerCase();
  // Routines live beside Code and run agent turns, so they use the Code profile.
  if (value === 'code' || value === 'routines') return 'code';
  return 'chat';
}

function cloneProfile(view) {
  const profile = PROFILES[normalizeView(view)];
  return {
    ...profile,
    tools: Array.isArray(profile.tools) ? profile.tools.slice() : null,
  };
}

function profileFor(view) {
  return { status: 'ok', ...cloneProfile(view) };
}

/* Return the tool names a surface may use. `available` is optional: when the
 * caller supplies the full list, Chat narrows it instead of inventing names. */
function toolsFor(view, available) {
  const name = normalizeView(view);
  if (name === 'code') return Array.isArray(available) ? available.slice() : null;
  if (!Array.isArray(available)) return CHAT_TOOLS.slice();
  return available.filter((tool) => CHAT_TOOLS.includes(typeof tool === 'string' ? tool : tool && tool.name));
}

function allowsTool(view, tool) {
  const name = normalizeView(view);
  if (name === 'code') return true;
  const wanted = String(tool || '');
  return CHAT_TOOLS.includes(wanted);
}

function promptFor(view) {
  const name = normalizeView(view);
  if (name === 'code') {
    return [
      'You are in the Code view, Ultron\'s execution surface.',
      'You have the full coding toolset. Read before editing, keep changes small, verify with the project checks,',
      'and use project memory (ULTRON.md/AGENTS.md) as the durable context for this folder.',
    ].join(' ');
  }
  return [
    'You are in the Chat view, Ultron\'s conversational surface.',
    `You may use only these tools: ${CHAT_TOOLS.join(', ')}.`,
    'You cannot edit files or run shell commands here. Inspect the project with read/glob/grep, search the web when needed,',
    'and use the memory tool to read or update shared project memory. If a task needs file changes or commands,',
    'tell the user to continue in the Code view.',
  ].join(' ');
}

function viewOfSession(session) {
  return normalizeView(session && session.view);
}

function sharedConfig() {
  return { status: 'ok', surfaces: SURFACES.slice(), config: { ...SHARED_CONFIG } };
}

module.exports = {
  id: 'F094',
  name: 'View sessions and tool profiles',
  part: 3,
  description: 'Keeps Chat and Code on separate sessions and tool profiles while sharing skills, hooks, MCP servers and project context.',
  functions: ['profileFor', 'toolsFor', 'allowsTool', 'promptFor', 'viewOfSession', 'sharedConfig'],
  actions: { profileFor, toolsFor, allowsTool, promptFor, viewOfSession, sharedConfig, normalizeView },
  async selftest() {
    const chat = profileFor('chat');
    const code = profileFor('code');
    const routines = profileFor('routines');
    const narrowed = toolsFor('chat', ['read', 'write', 'bash', 'grep', 'memory']);
    const all = toolsFor('code');
    const shared = sharedConfig();
    const chatPrompt = promptFor('chat');
    const codePrompt = promptFor('code');
    return {
      ok: chat.tools.includes('read')
        && !chat.tools.includes('write')
        && !chat.tools.includes('bash')
        && chat.canWrite === false
        && code.canWrite === true
        && code.tools === null
        && routines.view === 'code'
        && narrowed.includes('read')
        && narrowed.includes('memory')
        && !narrowed.includes('write')
        && !narrowed.includes('bash')
        && all === null
        && allowsTool('chat', 'write') === false
        && allowsTool('chat', 'memory') === true
        && allowsTool('code', 'bash') === true
        && viewOfSession({ view: 'code' }) === 'code'
        && viewOfSession({ view: 'plans' }) === 'chat'
        && shared.config.mcp.includes('shared')
        && shared.config.skills.includes('shared')
        && chatPrompt.includes('cannot edit files')
        && codePrompt.includes('full coding toolset'),
      detail: `chatTools=${chat.tools.length} codeAll=${code.tools === null} narrowed=${narrowed.join(',')} shared=${Object.keys(shared.config).length}`,
    };
  },
};