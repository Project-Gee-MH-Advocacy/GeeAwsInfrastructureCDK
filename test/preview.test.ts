import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { alphaBanner } from '../bin/alpha-banner'
import { previewTemplate } from '../bin/preview'

const sha = 'a3e48251'.repeat(5)
const template = [
  '    AllowedValues: [alpha, gamma]',
  '          EDITION: !Ref Edition',
  "          host = stage + '.projectgee.com'",
  "          label = 'Gamma · Staging'",
  '          def render(path, nonce):',
  "              #gee-preview b::before{{content:'';border-radius:50%;width:7px;height:7px;background:currentColor}}",
  '              strip = (\'<div id="gee-preview" role="note"><b>\'+label+\'</b>\'',
  "                       '<span>Sample answers only. Use fictional details.</span></div>')",
  "              if req.get('domainName', '').lower() != host:",
  '                  return reply(404)',
  "              if method not in ('GET','HEAD'):",
  '                  return reply(405)',
  '              try:',
  "                  return reply(200, render(path, nonce), 'text/html')"
].join('\n')

test('only the paired preprod host gets the microscope, small badge and renderer commit', () => {
  for (const source of [template, alphaBanner(template)]) {
    const result = previewTemplate(source, sha)
    assert.ok(result.includes("if req.get('domainName', '').lower() not in (host, 'preprod-' + host):"))
    assert.ok(result.includes("if req.get('domainName', '').lower() == 'preprod-' + host:"))
    assert.ok(result.includes('\\U0001f52c Preproduction <small class="gee-stage">({stage.upper()})</small>'))
    assert.ok(result.includes('a3e48251 | Preview for Testing'))
    assert.ok(result.includes('font:600 .84em'))
    assert.ok(result.includes("label = 'Gamma \\u00b7 Staging'"))
    assert.equal(previewTemplate(source.replace('·', '?'), sha), result)
    assert.ok(result.includes('Sample answers only. Use fictional details.'))
    assert.ok(result.indexOf('return reply(405)') < result.indexOf('Preview for Testing'))
    assert.ok(result.endsWith(source.split('              try:')[1]!))
    if (source !== template) assert.equal(alphaBanner(result), result)
    assert.equal(previewTemplate(result, sha), result)
    assert.equal(previewTemplate(result, 'b'.repeat(40)), result.replace('a3e48251', 'bbbbbbbb'))
  }
})

test('applies yellow and orange only to the new hosts and upgrades the first banner', () => {
  const result = previewTemplate(alphaBanner(template), sha)
  assert.ok(result.includes('#gee-preview:has(.gee-stage){{color:#493016'))
  assert.ok(result.includes('background:{"#fff5bd" if stage == "alpha" else "#ffb568"}}}'))
  const previous = result.replace(/\n +#gee-preview:has\(\.gee-stage\)[^\n]*\n[^\n]*\n[^\n]*/, '')
  assert.ok(!previous.includes('#fff5bd'))
  assert.equal(previewTemplate(previous, sha), result)
  assert.throws(() => previewTemplate(result.replace('#ffb568', '#123456'), sha))
})

test('rejects invalid commits, unknown renderers and partial edits', () => {
  for (const bad of ['', 'main', '3efa8726155f', 'a'.repeat(39) + '"', 'a'.repeat(64)]) {
    assert.throws(() => previewTemplate(template, bad), /commit/)
  }
  for (const bad of [
    template.replace('stage +', 'other +'), template.replace('!= host:', '!= other:'),
    template.replace('b::before', 'b::after'), template.replace('def render', 'def page'),
    template + '\n' + template, template + '\n              try:',
    previewTemplate(template, sha).replace('gee-build', 'other'),
    previewTemplate(template, sha).replace('Preview for Testing', 'Other')
  ]) assert.throws(() => previewTemplate(bad, sha))
})
