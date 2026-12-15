// Converts Atlassian Document Format (ADF) or plain strings into plain text.
export function adfToText(node) {
  if (node == null) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(adfToText).join('');
  const own = node.type === 'text' ? node.text || '' : '';
  const kids = Array.isArray(node.content) ? node.content.map(adfToText).join('') : '';
  const blockTypes = new Set(['paragraph', 'heading', 'listItem', 'bulletList', 'orderedList', 'taskItem', 'taskList', 'blockquote', 'codeBlock', 'rule']);
  const hardBreak = node.type === 'hardBreak' ? '\n' : '';
  return own + kids + hardBreak + (blockTypes.has(node.type) && kids && !kids.endsWith('\n') ? '\n' : '');
}
