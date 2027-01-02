import { readFileSync } from 'node:fs'

const originalGuard = "if req.get('domainName', '').lower() != host:"
const previewGuard = "if req.get('domainName', '').lower() not in (host, 'preprod-' + host):"
const originalRender = 'def render(path, nonce):'
const defaultRender = 'def render(path, nonce, label=label):'
const legacyHeading = [
  "heading = 'Preproduction  |  Alpha  |  For Testing Only' if req.get('domainName', '').lower() == 'alpha.projectgee.com' else label",
  "                  return reply(200, render(path, nonce, heading), 'text/html')"
].join('\n')
const stageReply = "return reply(200, render(path, nonce), 'text/html')"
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

// Recognize both deployed versions exactly before replacing their markup.
const microscopeStyles = [
  originalStyles,
  '#gee-preview:has(.gee-stage){{color:#493016;border-color:#49301626;',
  '  background:{"#fff5bd" if stage == "alpha" else "#ffb568"}}}',
  '#gee-preview .gee-stage{{border-color:#49301638;background:#49301608}}'
].join('\n              ')

const start = '              try:'
const microscopeBanner = [
  start,
  "                  if req.get('domainName', '').lower() == 'preprod-' + host:",
  '                      heading = (f\'<span>\\U0001f52c Preproduction <small class="gee-stage">({stage.upper()})</small></span> \'',
  '                                 \'<span class="gee-build"><span class="gee-divider">| </span>COMMIT | Preview for Testing</span>\')',
  "                      return reply(200, render(path, nonce, heading), 'text/html')"
].join('\n')

const compactStyles = [
  dot,
  '#gee-preview:has(.gee-stage){{color:#493016;border-color:#49301626;padding-block:8px;',
  '  background:{"#fff5bd" if stage == "alpha" else "#ffb568"}}}',
  '#gee-preview b:has(.gee-stage){{justify-content:center;flex-wrap:wrap;gap:.35em 1.15em}}',
  '#gee-preview b:has(.gee-stage)::before{{display:none}}',
  '#gee-preview .gee-name,#gee-preview .gee-build{{display:inline-flex;align-items:center;',
  '  justify-content:center;flex-wrap:wrap;gap:.25em .65em}}',
  '#gee-preview .gee-stage{{font:700 .84em/1.45 system-ui,sans-serif;letter-spacing:.05em;',
  '  padding:.08em .58em;border-radius:5px;background:{"#f5d760" if stage == "alpha" else "#ff8c37"}}}',
  '#gee-preview .gee-build{{font-weight:500;column-gap:1.15em}}',
  '@media(max-width:32em){{#gee-preview b:has(.gee-stage){{flex-direction:column}}',
  '  #gee-preview .gee-divider{{display:none}}}}'
].join('\n              ')

const compactBanner = [
  start,
  "                  if req.get('domainName', '').lower() == 'preprod-' + host:",
  '                      heading = (f\'<span class="gee-name">\\U0001f9ea Preproduction <small class="gee-stage">{stage.upper()}</small></span> \'',
  '                                 \'<span class="gee-build"><span aria-hidden="true" class="gee-divider">| </span>COMMIT \'',
  '                                 \'<span aria-hidden="true">|</span> Preview for Testing</span>\')',
  "                      return reply(200, render(path, nonce, heading, show_warning=False), 'text/html')"
].join('\n')
const title = "'<title>['+stage.title()+'] '"
const tab = "'<title>['+(stage.title() if show_warning else stage.upper())+'] '"
// The snapshot assigns new titles for full pages and for panels. Its baseTitle
// already contains the prefix, so leave the close-panel path alone.
const fullPageTitles = [
  tab + ', 1)',
  '              if not show_warning:',
  '                  for text in ("h.textContent.trim()", "title.textContent"):',
  "                      html = html.replace('document.title=' + text,",
  "                                          f\"document.title='[{stage.upper()}] ' + \" + text)"
].join('\n')
// Only the two title assignments change. Keep the full stage on the banner.
const pageTitles = fullPageTitles.replaceAll('stage.upper()', 'stage[0].upper()')
const datedStyles = compactStyles.replace('@media(max-width:32em)', '@media(max-width:55em)')
  .replace('#gee-preview .gee-divider{{display:none}}',
    '#gee-preview .gee-build{{flex-direction:column}} #gee-preview .gee-divider{{display:none}}')
// Widen all six gaps together, easing back to the old spacing near the 55em breakpoint.
const styles = datedStyles.replaceAll('1.15em', 'clamp(1.15em, 10vw - 4.5rem, 2em)')
const previousBanner = [
  start,
  "                  if req.get('domainName', '').lower() == 'preprod-' + host:",
  '                      heading = (f\'<span class="gee-name">\\U0001f9ea Pre-production <small class="gee-stage">{stage.upper()}</small></span> \'',
  '                                 \'<span class="gee-build"><span aria-hidden="true" class="gee-divider">|</span> \'',
  '                                 \'<span>Deployed on: STAMP</span> <span aria-hidden="true" class="gee-divider">|</span> \'',
  '                                 \'<span>Commit Hash: COMMIT</span> <span aria-hidden="true" class="gee-divider">|</span> \'',
  '                                 \'<span>Preview for Testing</span></span>\')',
  "                      return reply(200, render(path, nonce, heading, show_warning=False), 'text/html')"
].join('\n')
// Give the tube and the stage badge the same flex gap from the name.
const tube = '<span aria-hidden="true">\\U0001f9ea</span>'
const banner = previousBanner.replace('\\U0001f9ea', tube)
const warning = "'<span>Sample answers only. Use fictional details.</span>"
const oldNotice = warning + "</div>')"
const notice = "+ (" + warning + "' if show_warning else '') + '</div>')"

function once(source: string, before: string, after: string): string {
  if (source.split(before).length !== 2) throw new Error('Unexpected preview renderer')
  return source.replace(before, after)
}

// Remove only the retired Alpha override. A paired host still supplies its own
// heading, timestamp and commit. Reject unknown or partial edits.
export function restoreStageLabel(source: string): string {
  const paired = source.includes(previewGuard)
  const suffix = source.includes('show_warning=False') ? ', *, show_warning=True):' : '):'
  const legacyRender = 'def render(path, nonce, label' + suffix
  if (!source.includes(legacyRender)) {
    if (source.includes('For Testing Only') || source.split(stageReply).length !== 2) throw new Error('Unexpected stage label')
    return source
  }
  if (source.includes(stageReply)) throw new Error('Duplicate stage reply')
  const restored = once(source, legacyHeading, stageReply)
  return once(restored, legacyRender, paired ? 'def render(path, nonce, label=label' + suffix : originalRender)
    .replace('          - Restrict the original testing notice to the original Alpha host.\n', '')
}

export function previewTemplate(source: string, commit: string, deployedAt: string): string {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('Expected a full Git commit')
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/.test(deployedAt) ||
      new Date(deployedAt).toISOString().slice(0, 16) + 'Z' !== deployedAt) throw new Error('Expected a UTC deployment time')
  const stamp = deployedAt.replace('T', ' ')
  if (!source.includes("host = stage + '.projectgee.com'") ||
      !source.includes('EDITION: !Ref Edition') || !source.includes('AllowedValues: [alpha, gamma]') ||
      !source.includes('id="gee-preview" role="note"><b>\'+label+\'</b>')) throw new Error('Unknown preview stack')

  // Menu links request whole documents, including when the current page is selected.
  if (!source.includes("'cache-control': 'no-store'")) throw new Error('Expected uncached preview responses')
  const updated = source.includes(previewGuard)
  const compact = source.includes('show_warning=False')
  const initials = source.includes(pageTitles)
  const dated = initials || source.includes(tab)
  const dates = [...source.matchAll(/Deployed on: (\d{4}-\d\d-\d\d \d\d:\d\d(?:Z| UTC))/g)]
  if (dates.length !== Number(dated) || (dated && !compact)) throw new Error('Partial deployment details')
  const previous = [...source.matchAll(/(?:class="gee-divider">\| <\/span>|Commit(?: [Hh]ash)?: )([0-9a-f]{8})(?= |<\/span>)/g)]
  if (previous.length !== Number(updated) || (updated && source.includes(originalGuard)) ||
      (!updated && (compact || source.includes('gee-stage')))) throw new Error('Partial preview change')

  const signature = updated ? defaultRender : originalRender
  const render = defaultRender.replace('):', ', *, show_warning=True):')
  let result = once(restoreStageLabel(source), compact ? render : signature, render)
  const priorTitle = source.includes('if not show_warning:')
    ? (initials ? pageTitles : fullPageTitles)
    : (dated ? tab : title) + ', 1)'
  result = once(result, priorTitle, pageTitles)
  result = once(result, compact ? notice : oldNotice, notice)
  result = once(result, updated ? previewGuard : originalGuard, previewGuard)
  const priorStyles = source.includes('#gee-preview:has(.gee-stage)') ? microscopeStyles : originalStyles
  const priorDatedStyles = source.includes(datedStyles) ? datedStyles : styles
  result = once(result, dated ? priorDatedStyles : compact ? compactStyles : updated ? priorStyles : dot, styles)
  result = result.replace('Preserve the fictional details warning and the verified snapshot.',
    'Keep the verified snapshot on both hosts and the fictional details warning only on the original host.')
  // The exported YAML can lose the middle dot. Preserve the original labels
  // with Unicode escapes so another export cannot turn them into "?".
  result = result.replace(/'Alpha [·?] Testing'/, "'Alpha \\u00b7 Testing'")
    .replace(/'Gamma [·?] Staging'/, "'Gamma \\u00b7 Staging'")
  const priorLabel = source.match(/<span>(Commit(?: [Hh]ash)?:) /)?.[1]
  const layout = source.includes(tube) ? banner : previousBanner
  const datedBanner = priorLabel ? layout.replace('Commit Hash:', priorLabel) : layout
  const priorBanner = dated ? datedBanner.replace('STAMP', dates[0]![1]!) : compact ? compactBanner : microscopeBanner
  const before = updated ? priorBanner.replace('COMMIT', previous[0]![1]!) : start
  return once(result, before, banner.replace('COMMIT', commit.slice(0, 8)).replace('STAMP', stamp))
}

if (require.main === module) {
  const template: unknown = JSON.parse(readFileSync(0, 'utf8'))
  if (typeof template !== 'string') throw new Error('Expected the original CloudFormation YAML as a JSON string')
  process.stdout.write(previewTemplate(template, process.argv[2] ?? '', process.argv[3] ?? ''))
}
