import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = (relativePath: string) =>
  readFileSync(new URL('../src/' + relativePath, import.meta.url), 'utf8');

test('reports start without item photos but honor explicit image selection', () => {
  const content = source('components/ReportsView.tsx');
  assert.match(content, /useState<boolean>\(exportSelection\?\.showImages\s*\?\?\s*false\)/);
  assert.match(content, /showImageThumbnailsInStatement=\{showStatementImageThumbnails\}/);
  assert.match(content, /setShowStatementImageThumbnails\(prev\s*=>\s*!prev\)/);
  assert.match(content, /'إظهار صور الأصناف'/);
});

test('account statement modal starts without photos and can show them on demand', () => {
  const content = source('components/AccountStatementModal.tsx');
  assert.match(content, /setShowImageThumbnailsInStatement\]\s*=\s*useState<boolean>\(false\)/);
  assert.match(content, /setShowImageThumbnailsInStatement\(prev\s*=>\s*!prev\)/);
  assert.match(content, /'إظهار صور الأصناف'/);
  assert.match(content, /showImageThumbnailsInStatement=\{showImageThumbnailsInStatement\}/);
});

test('Telegram uses photo-free PDF by default with a matching filename', () => {
  const telegram = source('components/TelegramBotIntegration.tsx');
  const exporter = source('utils/useOfficialAppReportPdf.tsx');
  assert.match(telegram, /statementPdfFilename\(\{primaryName:party\.name,fromDate,toDate,showItemDetails:true,showImages:false\}\)/);
  assert.match(exporter, /showImages:pending\.showImages\s*\?\?\s*false/);
});
