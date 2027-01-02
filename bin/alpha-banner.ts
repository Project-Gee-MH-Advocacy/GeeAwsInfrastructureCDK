import { readFileSync } from 'node:fs'

const title = 'Preproduction  |  Alpha  |  For Testing Only'
const signature = 'def render(path, nonce):'
const call = "return reply(200, render(path, nonce), 'text/html')"
const selection = "heading = '" + title + "' if req.get('domainName', '').lower() == 'alpha.projectgee.com' else label"

// Keep the shared stage label intact for aliases. Never change it globally
// in a warm function serving more than one host.
export function alphaBanner(source: string): string {
  const changes = [
    [signature, source.includes('show_warning=False')
      ? 'def render(path, nonce, label, *, show_warning=True):'
      : 'def render(path, nonce, label):'],
    [call, selection + '\n                  ' + call.replace('path, nonce', 'path, nonce, heading')]
  ] as const
  if (!source.includes("host = stage + '.projectgee.com'") ||
      !source.includes('EDITION: !Ref Edition') || !source.includes('id="gee-preview" role="note"')) {
    throw new Error('Expected the Project Gee preview template')
  }
  const applied = source.includes(selection)
  for (const [before, after] of changes) {
    if (source.split(applied ? after : before).length !== 2 || source.includes(applied ? before : after)) {
      throw new Error('Unexpected preview renderer')
    }
  }
  return applied ? source : changes.reduce((text, [before, after]) => text.replace(before, after), source)
}

if (require.main === module) {
  const template: unknown = JSON.parse(readFileSync(0, 'utf8'))
  if (typeof template !== 'string') throw new Error('Expected a JSON string containing the original YAML')
  process.stdout.write(alphaBanner(template))
}
