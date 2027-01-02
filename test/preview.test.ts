import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { previewTemplate as render, restoreStageLabel } from '../bin/preview'

const previewTemplate = (source: string, commit: string) => render(source, commit, '2027-01-02T06:00Z')

const sha = 'a3e48251'.repeat(5)
const template = [
  '    AllowedValues: [alpha, gamma]',
  '          EDITION: !Ref Edition',
  "          host = stage + '.projectgee.com'",
  "          label = 'Gamma · Staging'",
  '          def render(path, nonce):',
  "              html = html.replace('<title>', '<title>['+stage.title()+'] ', 1)",
  "              #gee-preview b::before{{content:'';border-radius:50%;width:7px;height:7px;background:currentColor}}",
  '              strip = (\'<div id="gee-preview" role="note"><b>\'+label+\'</b>\'',
  "                       '<span>Sample answers only. Use fictional details.</span></div>')",
  "              headers = {'cache-control': 'no-store'}",
  "              if req.get('domainName', '').lower() != host:",
  '                  return reply(404)',
  "              if method not in ('GET','HEAD'):",
  '                  return reply(405)',
  '              try:',
  "                  return reply(200, render(path, nonce), 'text/html')"
].join('\n')

function withOldNotice(source: string): string {
  return source.replace(/def render\(path, nonce(?:, label=label)?/, 'def render(path, nonce, label')
    .replace("return reply(200, render(path, nonce), 'text/html')", [
      "heading = 'Preproduction  |  Alpha  |  For Testing Only' if req.get('domainName', '').lower() == 'alpha.projectgee.com' else label",
      "                  return reply(200, render(path, nonce, heading), 'text/html')"
    ].join('\n'))
}

test('restores the stage label without touching the paired banner or fictional details warning', () => {
  for (const source of [template, previewTemplate(template, sha)]) {
    const legacy = withOldNotice(source)
    assert.equal(restoreStageLabel(legacy), source)
    assert.equal(restoreStageLabel(source), source)
    assert.equal(previewTemplate(legacy, sha), previewTemplate(source, sha))
    assert.throws(() => previewTemplate(legacy.replace('For Testing Only', 'custom'), sha))
    assert.throws(() => previewTemplate(legacy.replace('nonce, label', 'nonce, label=label'), sha))
    assert.throws(() => restoreStageLabel(legacy + "\nreturn reply(200, render(path, nonce), 'text/html')"))
  }
})

test('only the paired preprod host gets the test tube, stage and spaced commit without the sample notice', () => {
  for (const source of [template, withOldNotice(template)]) {
    const result = previewTemplate(source, sha)
    assert.ok(result.includes("if req.get('domainName', '').lower() not in (host, 'preprod-' + host):"))
    assert.ok(result.includes("if req.get('domainName', '').lower() == 'preprod-' + host:"))
    const tube = '<span aria-hidden="true">\\U0001f9ea</span>'
    assert.ok(result.includes(tube + ' Pre-production <small class="gee-stage">{stage.upper()}</small>'))
    assert.ok(result.includes('gap:.25em .65em'))
    assert.equal(previewTemplate(result.replace(tube, '\\U0001f9ea'), sha), result)
    assert.ok(result.includes("'<title>['+(stage.title() if show_warning else stage[0].upper())+'] '"))
    assert.match(result, /Deployed on: 2027-01-02 06:00Z[\s\S]*Commit Hash: a3e48251[\s\S]*Preview for Testing/)
    assert.equal(previewTemplate(result.replace('06:00Z', '06:00 UTC'), sha), result)
    assert.throws(() => previewTemplate(result.replace('06:00Z', '06:00 Z'), sha))
    for (const label of ['Commit:', 'Commit hash:', 'Commit Hash:']) {
      const oldBanner = result.replace('Commit Hash: a3e48251', label + ' 1234abcd')
      assert.equal(previewTemplate(oldBanner, sha), result)
    }
    assert.equal(render(result, sha, '2027-01-03T00:12Z'), result.replace('2027-01-02 06:00', '2027-01-03 00:12'))
    assert.ok(result.includes('font:700 .84em'))
    assert.ok(result.includes("label = 'Gamma \\u00b7 Staging'"))
    assert.equal(previewTemplate(source.replace('·', '?'), sha), result)
    assert.ok(result.includes("Sample answers only. Use fictional details.</span>' if show_warning else ''"))
    assert.ok(result.includes('*, show_warning=True):'))
    assert.equal(result.split('show_warning=False').length, 2)
    assert.ok(result.includes("return reply(200, render(path, nonce, heading, show_warning=False), 'text/html')"))
    assert.ok(result.indexOf('return reply(405)') < result.indexOf('Preview for Testing'))
    assert.ok(result.endsWith(template.split('              try:')[1]!))
    assert.ok(!result.includes('For Testing Only'))
    assert.equal(previewTemplate(result, sha), result)
    assert.equal(previewTemplate(result, 'b'.repeat(40)), result.replace('a3e48251', 'bbbbbbbb'))
  }
})

test('requires no-store for fresh menu navigation on first install and upgrade', () => {
  for (const source of [template, previewTemplate(template, sha)]) {
    assert.ok(previewTemplate(source, sha).includes("'cache-control': 'no-store'"))
    assert.throws(() => previewTemplate(source.replace('no-store', 'max-age=600'), sha), /uncached/)
    assert.throws(() => previewTemplate(source.replace('cache-control', 'other'), sha), /uncached/)
  }
})

test('use the stage initial on page and panel titles without doubling the restored title', () => {
  const result = previewTemplate(template, sha)
  assert.match(result, /if not show_warning:\n +for text in \("h.textContent.trim\(\)", "title.textContent"\):/)
  assert.ok(result.includes("document.title='[{stage[0].upper()}] ' + "))
  assert.equal(result.match(/document\.title=/g)?.length, 2)
  assert.equal(result.match(/stage\[0\]\.upper\(\)/g)?.length, 2)
  const fullNames = result.replaceAll('stage[0].upper()', 'stage.upper()')
  assert.equal(previewTemplate(fullNames, sha), result)
  assert.equal(previewTemplate(fullNames.replace('Commit Hash:', 'Commit:'), sha), result)
  assert.throws(() => previewTemplate(result.replace('stage[0].upper()', 'stage.upper()'), sha))
  const earlier = fullNames.replace(/\n +if not show_warning:\n[^\n]+\n[^\n]+\n[^\n]+/, '')
  assert.notEqual(earlier, fullNames)
  assert.equal(previewTemplate(earlier, sha), result)
  assert.equal(previewTemplate(earlier.replace('Commit Hash:', 'Commit hash:'), sha), result)
  assert.throws(() => previewTemplate(result.replace('h.textContent.trim()', 'baseTitle'), sha))
})

test('widens both sides of every preview divider without changing the stacked layout', () => {
  const result = previewTemplate(template, sha)
  const gap = 'clamp(1.15em, 10vw - 4.5rem, 2em)'
  assert.ok(result.includes('gap:.35em ' + gap))
  assert.ok(result.includes('column-gap:' + gap))
  assert.ok(result.includes('@media(max-width:55em)'))
  assert.ok(result.includes('#gee-preview .gee-divider{{display:none}}'))
  const previous = result.replaceAll(gap, '1.15em')
  assert.equal(previewTemplate(previous, sha), result)
  assert.equal(previewTemplate(result, sha), result)
  assert.throws(() => previewTemplate(result.replace(gap, '1.15em'), sha))
})

test('upgrades both microscope versions to the same darker badges as a fresh install', () => {
  const oldStyles = [
    '#gee-preview b:has(.gee-stage){{justify-content:center;flex-wrap:wrap;gap:2px 7px}}',
    '#gee-preview b:has(.gee-stage)::before{{display:none}}',
    '#gee-preview .gee-stage{{display:inline-block;vertical-align:middle;font:600 .84em/1.4 system-ui,sans-serif;',
    '  letter-spacing:.04em;padding:0 .42em;border-radius:5px;border:1px solid {ink}32;background:{ink}08}}',
    '#gee-preview .gee-build{{font-weight:500}}',
    '@media(max-width:30em){{#gee-preview .gee-divider{{display:none}}}}',
    '#gee-preview:has(.gee-stage){{color:#493016;border-color:#49301626;',
    '  background:{"#fff5bd" if stage == "alpha" else "#ffb568"}}}',
    '#gee-preview .gee-stage{{border-color:#49301638;background:#49301608}}'
  ]
  for (const source of [template, withOldNotice(template)]) {
    const result = previewTemplate(source, sha)
    assert.ok(result.includes('background:{"#fff5bd" if stage == "alpha" else "#ffb568"}}}'))
    assert.ok(result.includes('background:{"#f5d760" if stage == "alpha" else "#ff8c37"}}}'))
    for (const styles of [oldStyles.slice(0, 6), oldStyles]) {
      const previous = source.replace('nonce):', 'nonce, label=label):')
        .replace('!= host:', "not in (host, 'preprod-' + host):")
        .replace('background:currentColor}}', ['background:currentColor}}', ...styles].join('\n              '))
        .replace('try:', [
          'try:',
          "                  if req.get('domainName', '').lower() == 'preprod-' + host:",
          '                      heading = (f\'<span>\\U0001f52c Preproduction <small class="gee-stage">({stage.upper()})</small></span> \'',
          '                                 \'<span class="gee-build"><span class="gee-divider">| </span>6faec4c2 | Preview for Testing</span>\')',
          "                      return reply(200, render(path, nonce, heading), 'text/html')"
        ].join('\n'))
      assert.equal(previewTemplate(previous, sha), result)
    }
    assert.throws(() => previewTemplate(result.replace('#ffb568', '#123456'), sha))
    assert.throws(() => previewTemplate(result.replace('show_warning=False', 'show_warning=True'), sha))
  }
})

test('rejects invalid commits, unknown renderers and partial edits', () => {
  for (const bad of ['', '2027-02-29T12:30Z', '2027-01-02T06:00', '2027-01-02T06:00Z<script>']) {
    assert.throws(() => render(template, sha, bad))
  }
  for (const bad of ['', 'main', '3efa8726155f', 'a'.repeat(39) + '"', 'a'.repeat(64)]) {
    assert.throws(() => previewTemplate(template, bad), /commit/)
  }
  for (const bad of [
    template.replace('stage.title()', 'other.title()'),
    previewTemplate(template, sha).replace('Deployed on:', 'Date:'),
    template.replace('stage +', 'other +'), template.replace('!= host:', '!= other:'),
    template.replace('b::before', 'b::after'), template.replace('def render', 'def page'),
    template + '\n' + template, template + '\n              try:',
    previewTemplate(template, sha).replace('gee-build', 'other'),
    previewTemplate(template, sha).replace('Preview for Testing', 'Other')
  ]) assert.throws(() => previewTemplate(bad, sha))
})
