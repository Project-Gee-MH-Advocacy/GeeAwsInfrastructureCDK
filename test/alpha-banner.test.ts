import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { alphaBanner } from '../bin/alpha-banner'

const template = [
  '          EDITION: !Ref Edition',
  "          host = stage + '.projectgee.com'",
  '          def render(path, nonce):',
  '              strip = (\'<div id="gee-preview" role="note"><b>\'+label+\'</b>\'',
  "                       '<span>Sample answers only. Use fictional details.</span></div>')",
  "              if req.get('domainName', '').lower() != host:",
  '                  return reply(404)',
  '              try:',
  "                  return reply(200, render(path, nonce), 'text/html')"
].join('\n')

test('only the original Alpha address gets the testing notice, even with an alias', () => {
  for (const source of [template, template.replace('!= host:', "not in (host, 'preprod-' + host):")]) {
    const result = alphaBanner(source)
    assert.equal(result, source.replace('def render(path, nonce):', 'def render(path, nonce, label):')
      .replace('return reply(200, render(path, nonce)', [
        "heading = 'Preproduction  |  Alpha  |  For Testing Only' if req.get('domainName', '').lower() == 'alpha.projectgee.com' else label",
        '                  return reply(200, render(path, nonce, heading)'
      ].join('\n')))
    assert.equal(alphaBanner(result), result)
  }
})

test('refuses an unknown, partial or ambiguous renderer', () => {
  for (const bad of [template.replace('gee-preview', 'other'), template.replace('def render', 'def page'),
    template.replace('render(path, nonce):', 'render(path, nonce, label):'), template + '\n' + template]) {
    assert.throws(() => alphaBanner(bad))
  }
})
