// Smia's read-only view of the very same schemas returned by tools/list.
import { tools } from '../mcp/server.mjs';

function category(name) {
  if (name === 'todo_git') return 'Git';
  if (name === 'todo_tools') return 'Other';
  if (['todo_projects', 'todo_guide'].includes(name)) return 'Projects and rules';
  if (name.startsWith('todo_')) return 'Your to-do list';
  if (/^(model|runtime)_/.test(name)) return 'Models and runtimes';
  return 'Other';
}

// Short help for fields where the wire schema only gives the type.
const help = {
  query: 'Words to search for.', prUrl: 'Link to the pull request.', pr: 'Pull request number.',
  question: 'The question to ask.', options: 'Choices to show the owner.', blocking: 'Wait for an answer before continuing.',
  all: 'Include all files.', staged: 'Show staged changes.', message: 'Commit message.', branch: 'Branch name.',
  number: 'Issue or pull request number.', title: 'Title on GitHub.', body: 'Description on GitHub.', draft: 'Open as a draft.',
  repo: 'Model repository in owner/repo form.', link: 'Hugging Face link to a GGUF file.',
  stop: 'Pause the download and keep the partial file.', confirm: 'Set to true only after the owner confirms removal.',
  address: 'Local or private server address.',
};

export const mcpTools = tools.map(tool => ({
  ...tool, category: category(tool.name),
  inputs: Object.entries(tool.inputSchema.properties).map(([name, field]) => ({
    name, type: field.type, required: tool.inputSchema.required.includes(name),
    description: field.description || field.enum?.join(', ') ||
      (name === 'id' ? (tool.name === 'todo_git' ? 'Commit id.' : 'Download id from model_download.') : help[name]),
  })),
}));
