/**
 * Profile pictures of agents: src/assets/agents/<name>.svg, one colour is enough. They are shown in white on the black
 * that only agents have. Without a file, the initial stays.
 */
const files = import.meta.glob<string>('../assets/agents/*.svg', { query: '?raw', import: 'default', eager: true });

export function whiteIcon(svg: string): string {
  const one = svg
    .replace(/<\?xml[^>]*>|<!--[\s\S]*?-->/g, '')
    .replace(/(fill|stroke)="(?!none)[^"]*"/g, '$1="#F2F3F1"')
    .replace(/(fill|stroke):\s*(?!none)[^;"}]+/g, '$1:#F2F3F1')
    .replace(/currentColor/g, '#F2F3F1');
  // Shapes without a colour of their own are black otherwise
  const root = /<svg[^>]*>/.exec(one)?.[0] ?? '';
  return /\sfill=/.test(root) ? one : one.replace('<svg', '<svg fill="#F2F3F1"');
}

export function agentIcon(name: string, icons: Record<string, string> = files): string | null {
  const svg = Object.entries(icons).find(([path]) => path.endsWith(`/${name}.svg`))?.[1];
  return svg ? `url("data:image/svg+xml,${encodeURIComponent(whiteIcon(svg))}")` : null;
}
