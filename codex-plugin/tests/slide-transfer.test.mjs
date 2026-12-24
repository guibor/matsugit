import test from 'node:test';
import assert from 'node:assert/strict';
import {compactSlideTransfer} from '../src/store.mjs';

test('only the known Quarto chain in an embedded head stylesheet is reduced',()=>{
  const font=Buffer.alloc(50);
  font.write('wOFF');font.writeUInt32BE(font.length,8);
  const css="@font-face {font-family: 'Source Sans Pro';src: url(data:application/vnd.ms-fontobject;base64,abcd);"+
    "src: url(data:application/vnd.ms-fontobject;base64,abcd) format('embedded-opentype'),"+
    "url(data:font/woff;base64,"+font.toString('base64')+") format('woff'),"+
    "url(data:font/ttf;base64,abcd) format('truetype');font-weight: normal;}";
  const link=s=>'<link href="data:text/css,'+encodeURIComponent(s)+'">';
  const page=s=>'<head>'+link(s)+'</head><body>'+link(css)+'</body>';
  const result=compactSlideTransfer(page(css));
  assert.ok(result.endsWith('<body>'+link(css)+'</body>'));
  assert.ok(!decodeURIComponent(result.split('</head>')[0]).includes('fontobject'));
  assert.ok(result.includes(font.toString('base64').slice(0,16)));
  for (const other of [css.replace('Source Sans Pro','Custom'),css.replace('d09G','ssss'),css.replace('woff;', 'woff2;')])
    assert.equal(compactSlideTransfer(page(other)),page(other));
  assert.equal(compactSlideTransfer(result),result);
});
