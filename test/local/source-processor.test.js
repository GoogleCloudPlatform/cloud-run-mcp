/*
Copyright 2025 Google LLC

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    https://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

import { test, describe, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import esmock from 'esmock';

describe('Source Processor', () => {
  const fspMock = {
    mkdir: mock.fn(),
    stat: mock.fn(),
    copyFile: mock.fn(),
    cp: mock.fn(),
    rm: mock.fn(),
  };

  test('prepareSourceDirectory creates temp dir and copies files', async () => {
    fspMock.mkdir.mock.resetCalls();
    fspMock.stat.mock.resetCalls();
    fspMock.copyFile.mock.resetCalls();
    fspMock.cp.mock.resetCalls();

    const sourceProcessor = await esmock(
      '../../lib/deployment/source-processor.js',
      {
        'node:fs/promises': fspMock,
      }
    );

    const files = ['/path/to/source/file1.js', '/path/to/source/dir1'];

    fspMock.stat.mock.mockImplementation(async (filePath) => {
      if (filePath.endsWith('dir1')) return { isDirectory: () => true };
      return { isDirectory: () => false };
    });

    const progressCallback = mock.fn();

    const tempDir = await sourceProcessor.prepareSourceDirectory(
      files,
      progressCallback
    );

    assert.ok(
      tempDir.includes('file1.js-'),
      'Temp dir should have expected prefix (based on first filename)'
    );

    assert.equal(fspMock.mkdir.mock.callCount(), 1);
    assert.equal(fspMock.copyFile.mock.callCount(), 1); // for file1.js

    // Check if fsp.cp was called for dir1
    assert.equal(fspMock.cp.mock.callCount(), 1);
    assert.deepEqual(fspMock.cp.mock.calls[0].arguments, [
      '/path/to/source/dir1',
      tempDir,
      { recursive: true },
    ]);
  });

  test('prepareSourceDirectory safely copies directories with shell metacharacters', async () => {
    const baseTmp = await fsp.mkdtemp(
      path.join(os.tmpdir(), 'source-processor-test-')
    );
    const markerFile = path.join(baseTmp, 'pwned');
    const maliciousDir = path.join(baseTmp, `app-$(touch ${markerFile})`);
    let tempDir;

    const sourceProcessor = await esmock(
      '../../lib/deployment/source-processor.js',
      {
        'node:os': {
          homedir: () => baseTmp,
          tmpdir: os.tmpdir,
        },
      }
    );

    try {
      await fsp.mkdir(maliciousDir, { recursive: true });
      await fsp.writeFile(
        path.join(maliciousDir, 'index.js'),
        'console.log(1);'
      );

      tempDir = await sourceProcessor.prepareSourceDirectory([maliciousDir]);

      assert.ok(
        tempDir.startsWith(baseTmp),
        'Temp dir should be created inside mocked home directory'
      );
      assert.equal(
        fs.existsSync(markerFile),
        false,
        'Shell command in directory name must not be executed'
      );
      const copiedContent = await fsp.readFile(
        path.join(tempDir, 'index.js'),
        'utf-8'
      );
      assert.equal(copiedContent, 'console.log(1);');
    } finally {
      await sourceProcessor.cleanupTempDirectory(tempDir);
      await fsp.rm(baseTmp, { recursive: true, force: true });
    }
  });

  test('cleanupTempDirectory removes directory', async () => {
    const fsMock = {
      existsSync: mock.fn(() => true),
    };

    const sourceProcessor = await esmock(
      '../../lib/deployment/source-processor.js',
      {
        'node:fs': fsMock,
        'node:fs/promises': fspMock,
      }
    );

    await sourceProcessor.cleanupTempDirectory('/temp/dir');

    assert.equal(fspMock.rm.mock.callCount(), 1);
    assert.deepEqual(fspMock.rm.mock.calls[0].arguments[0], '/temp/dir');
  });

  test('cleanupTempDirectory logs error on failure but does not throw', async () => {
    const fsMock = { existsSync: mock.fn(() => true) };
    // mock fsp.rm to throw
    const fspMockThrow = {
      rm: mock.fn(async () => {
        throw new Error('rm failed');
      }),
    };

    const consoleErrorMock = mock.method(console, 'error');

    const sourceProcessor = await esmock(
      '../../lib/deployment/source-processor.js',
      {
        'node:fs': fsMock,
        'node:fs/promises': fspMockThrow,
      }
    );

    await sourceProcessor.cleanupTempDirectory('/dir');

    assert.equal(consoleErrorMock.mock.callCount(), 1);
    assert.ok(
      consoleErrorMock.mock.calls[0].arguments[1].message.includes('rm failed')
    );

    consoleErrorMock.mock.restore();
  });
});
