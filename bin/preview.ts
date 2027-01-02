import { readFileSync } from 'node:fs'

const originalGuard = "if req.get('domainName', '').lower() != host:"
const previewGuard = "if req.get('domainName', '').lower() not in (host, 'preprod-' + host):"
const originalRender = 'def render(path, nonce):'
const defaultRender = 'def render(path, nonce, label=label):'
const alphaRender = 'def render(path, nonce, label):'
const dot = "#gee-preview b::before{{content:'';border-radius:50%;width:7px;height:7px;background:currentColor}}"
const originalStyles = [
  dot,
  '#gee-preview b:has(.gee-stage){{justify-content:center;flex-wrap:wrap;gap:2px 7px}}',
  '#gee-preview b:has(.gee-stage)::before{{display:none}}',
  '#gee-preview .gee-stage{{display:inline-block;vertical-align:middle;font:600 .84em/1.4 system-ui,sans-serif;',
  '  letter-spacing:.04em;padding:0 .42em;border-radius:5px;border:1px solid {ink}32;background:{ink}08}}',
  '#gee-preview .gee-build{{font-weight:500}}',
  '@media(max-width:30em){{#gee-preview .gee-divider{{display:none}}}}'
].join('\n              ')

// Only the two new hosts render a stage badge. Their original counterparts
// share the same function and keep their existing purple and green notices.
const styles = [
  originalStyles,
  '#gee-preview:has(.gee-stage){{color:#493016;border-color:#49301626;',
  '  background:{"#fff5bd" if stage == "alpha" else "#ffb568"}}}',
  '#gee-preview .gee-stage{{border-color:#49301638;background:#49301608}}'
].join('\n              ')

const start = '              try:'
const banner = [
  start,
  "                  if req.get('domainName', '').lower() == 'preprod-' + host:",
  '                      heading = (f\'<span>\\U0001f52c Preproduction <small class="gee-stage">({stage.upper()})</small></span> \'',
  '                                 \'<span class="gee-build"><span class="gee-divider">| </span>COMMIT | Preview for Testing</span>\')',
  "                      return reply(200, render(path, nonce, heading), 'text/html')"
].join('\n')

function once(source: string, before: string, after: string): string {
  if (source.split(before).length !== 2) throw new Error('Unexpected preview renderer')
  return source.replace(before, after)
}

// The original Alpha notice can already supply a request-specific label.
// Keep it and the original Gamma label separate from the two new hosts.
export function previewTemplate(source: string, commit: string): string {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('Expected a full Git commit')
  if (!source.includes("host = stage + '.projectgee.com'") ||
      !source.includes('EDITION: !Ref Edition') || !source.includes('AllowedValues: [alpha, gamma]') ||
      !source.includes('id="gee-preview" role="note"><b>\'+label+\'</b>')) throw new Error('Unknown preview stack')

  const updated = source.includes(previewGuard)
  const signature = source.includes(alphaRender) ? alphaRender : updated ? defaultRender : originalRender
  const previous = source.match(/([0-9a-f]{8}) \| Preview for Testing/g) ?? []
  if (previous.length !== Number(updated) || (updated && source.includes(originalGuard)) ||
      (!updated && source.includes('gee-stage'))) throw new Error('Partial preview change')

  let result = once(source, signature, signature === originalRender ? defaultRender : signature)
  result = once(result, updated ? previewGuard : originalGuard, previewGuard)
  const priorStyles = source.includes('#gee-preview:has(.gee-stage)') ? styles : originalStyles
  result = once(result, updated ? priorStyles : dot, styles)
  // The exported YAML can lose the middle dot. Preserve the original labels
  // with Unicode escapes so another export cannot turn them into "?".
  result = result.replace(/'Alpha [·?] Testing'/, "'Alpha \\u00b7 Testing'")
    .replace(/'Gamma [·?] Staging'/, "'Gamma \\u00b7 Staging'")
  const before = updated ? banner.replace('COMMIT', previous[0]!.slice(0, 8)) : start
  return once(result, before, banner.replace('COMMIT', commit.slice(0, 8)))
}

if (require.main === module) {
  const template: unknown = JSON.parse(readFileSync(0, 'utf8'))
  if (typeof template !== 'string') throw new Error('Expected the original CloudFormation YAML as a JSON string')
  process.stdout.write(previewTemplate(template, process.argv[2] ?? ''))
}
