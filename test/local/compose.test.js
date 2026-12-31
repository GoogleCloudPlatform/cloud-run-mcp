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

import { test, describe, mock, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import esmock from 'esmock';
import fs from 'node:fs';
import os from 'node:os';
import path from 'path';

describe('Compose Deployment', () => {
  const osMock = {
    homedir: () => '/home/user',
  };

  const helpersMock = {
    logAndProgress: mock.fn(),
  };

  const artifactsMock = {
    ensureRepositoryDownloaded: mock.fn(),
  };

  const childProcessMock = {
    execFile: mock.fn(),
  };

  test('runCompose successfully ensures download', async () => {
    artifactsMock.ensureRepositoryDownloaded.mock.resetCalls();
    artifactsMock.ensureRepositoryDownloaded.mock.mockImplementation(
      () => '/home/user/.cloud-run-mcp/bin/run-compose'
    );

    const compose = await esmock('../../lib/deployment/compose.js', {
      os: osMock,
      '../../lib/util/helpers.js': helpersMock,
      '../../lib/util/artifacts.js': artifactsMock,
    });

    try {
      const result = await compose.runCompose('fake-token', mock.fn());

      assert.strictEqual(result, '/home/user/.cloud-run-mcp/bin/run-compose');
      assert.strictEqual(
        artifactsMock.ensureRepositoryDownloaded.mock.callCount(),
        1
      );

      // Verify parameters passed to ensureRepositoryDownloaded
      const call = artifactsMock.ensureRepositoryDownloaded.mock.calls[0];
      assert.strictEqual(
        call.arguments[0],
        '/home/user/.cloud-run-mcp/bin/run-compose'
      );
      assert.strictEqual(call.arguments[1].project, 'serverless-runtimes-qa');
      assert.strictEqual(call.arguments[1].location, 'us-central1');
      assert.strictEqual(call.arguments[1].repository, 'run-compose');
      assert.strictEqual(call.arguments[2], 'fake-token');
    } finally {
      // No need to restore env since we didn't use it
    }
  });

  test('runCompose returns null if download fails', async () => {
    artifactsMock.ensureRepositoryDownloaded.mock.resetCalls();
    artifactsMock.ensureRepositoryDownloaded.mock.mockImplementation(
      () => null
    );

    const compose = await esmock('../../lib/deployment/compose.js', {
      os: osMock,
      '../../lib/util/helpers.js': helpersMock,
      '../../lib/util/artifacts.js': artifactsMock,
    });

    const result = await compose.runCompose('fake-token', mock.fn());

    assert.strictEqual(result, null);
    assert.strictEqual(
      artifactsMock.ensureRepositoryDownloaded.mock.callCount(),
      1
    );
  });

  test('runCompose returns null if platform not supported', async () => {
    // Save original platform
    const originalPlatform = process.platform;
    Object.defineProperty(process, 'platform', {
      value: 'win32',
      configurable: true,
    });

    try {
      const compose = await esmock('../../lib/deployment/compose.js', {
        os: osMock,
        '../../lib/util/helpers.js': helpersMock,
        '../../lib/util/artifacts.js': artifactsMock,
      });

      const result = await compose.runCompose('fake-token', mock.fn());
      assert.strictEqual(result, null);
    } finally {
      Object.defineProperty(process, 'platform', {
        value: originalPlatform,
        configurable: true,
      });
    }
  });

  test('resourceCompose returns stdout on success', async () => {
    childProcessMock.execFile.mock.resetCalls();
    childProcessMock.execFile.mock.mockImplementation(
      (file, args, opts, cb) => {
        if (typeof opts === 'function') {
          cb = opts;
        }
        cb(null, { stdout: '{"resources": []}', stderr: '' });
      }
    );

    const compose = await esmock('../../lib/deployment/compose.js', {
      child_process: childProcessMock,
      '../../lib/util/helpers.js': helpersMock,
    });

    const result = await compose.resourceCompose(
      '/bin/run-compose',
      '/path/to/compose.yaml',
      'us-central1',
      mock.fn()
    );

    assert.strictEqual(result, '{"resources": []}');
    assert.strictEqual(childProcessMock.execFile.mock.callCount(), 1);
    const call = childProcessMock.execFile.mock.calls[0];
    assert.strictEqual(call.arguments[0], '/bin/run-compose');
    assert.deepEqual(call.arguments[1], [
      'resource',
      '/path/to/compose.yaml',
      '--region',
      'us-central1',
      '--out',
      '.',
    ]);
    assert.strictEqual(call.arguments[2].cwd, '/path/to');
  });

  test('resourceCompose logs warning on stderr but returns stdout', async () => {
    childProcessMock.execFile.mock.resetCalls();
    helpersMock.logAndProgress.mock.resetCalls();
    childProcessMock.execFile.mock.mockImplementation(
      (file, args, opts, cb) => {
        if (typeof opts === 'function') {
          cb = opts;
        }
        cb(null, { stdout: 'output', stderr: 'some warning' });
      }
    );

    const compose = await esmock('../../lib/deployment/compose.js', {
      child_process: childProcessMock,
      '../../lib/util/helpers.js': helpersMock,
    });

    const result = await compose.resourceCompose(
      '/bin/run-compose',
      '/path/to/compose.yaml',
      'us-central1',
      mock.fn()
    );

    assert.strictEqual(result, 'output');
    // Verify logAndProgress was called with warn for stderr
    const warnCall = helpersMock.logAndProgress.mock.calls.find(
      (c) => c.arguments[2] === 'warn'
    );
    assert.ok(warnCall);
    assert.ok(warnCall.arguments[0].includes('some warning'));
  });

  test('resourceCompose throws error if execFile fails', async () => {
    childProcessMock.execFile.mock.resetCalls();
    childProcessMock.execFile.mock.mockImplementation(
      (file, args, opts, cb) => {
        if (typeof opts === 'function') {
          cb = opts;
        }
        cb(new Error('execFile failed'), { stdout: '', stderr: '' });
      }
    );

    const compose = await esmock('../../lib/deployment/compose.js', {
      child_process: childProcessMock,
      '../../lib/util/helpers.js': helpersMock,
    });

    await assert.rejects(
      compose.resourceCompose(
        '/bin/run-compose',
        '/path/to/compose.yaml',
        'us-central1',
        mock.fn()
      ),
      {
        message: /Failed to get resources for compose file: execFile failed/,
      }
    );
  });

  test('translateCompose returns stdout on success', async () => {
    childProcessMock.execFile.mock.resetCalls();
    childProcessMock.execFile.mock.mockImplementation(
      (file, args, opts, cb) => {
        if (typeof opts === 'function') {
          cb = opts;
        }
        cb(null, { stdout: 'translated output', stderr: '' });
      }
    );

    const compose = await esmock('../../lib/deployment/compose.js', {
      child_process: childProcessMock,
      '../../lib/util/helpers.js': helpersMock,
    });

    const result = await compose.translateCompose(
      '/bin/run-compose',
      '/path/to/compose.yaml',
      'us-central1',
      '123456789',
      mock.fn()
    );

    assert.strictEqual(result, 'translated output');
    assert.strictEqual(childProcessMock.execFile.mock.callCount(), 1);
    const call = childProcessMock.execFile.mock.calls[0];
    assert.strictEqual(call.arguments[0], '/bin/run-compose');
    assert.strictEqual(call.arguments[1][0], 'translate');
    assert.strictEqual(call.arguments[1][1], '/path/to/compose.yaml');
    assert.strictEqual(call.arguments[1][7], '.'); // Currently it's '.'
    assert.strictEqual(call.arguments[2].cwd, '/path/to');
  });

  test('translateCompose handles resourcesConfig', async () => {
    childProcessMock.execFile.mock.resetCalls();
    childProcessMock.execFile.mock.mockImplementation(
      (file, args, opts, cb) => {
        if (typeof opts === 'function') {
          cb = opts;
        }
        cb(null, { stdout: 'translated output with config', stderr: '' });
      }
    );

    const compose = await esmock('../../lib/deployment/compose.js', {
      child_process: childProcessMock,
      '../../lib/util/helpers.js': helpersMock,
    });

    const resourcesConfig = { some: 'config' };
    const result = await compose.translateCompose(
      '/bin/run-compose',
      '/path/to/compose.yaml',
      'us-central1',
      '123456789',
      mock.fn(),
      resourcesConfig
    );

    assert.strictEqual(result, 'translated output with config');
    const call = childProcessMock.execFile.mock.calls[0];
    const args = call.arguments[1];
    assert.ok(args.includes('--resources-config'));
    assert.ok(args.includes(JSON.stringify(resourcesConfig)));
  });

  test('translateCompose throws error if execFile fails', async () => {
    childProcessMock.execFile.mock.resetCalls();
    childProcessMock.execFile.mock.mockImplementation(
      (file, args, opts, cb) => {
        if (typeof opts === 'function') {
          cb = opts;
        }
        cb(new Error('translation failed'), { stdout: '', stderr: '' });
      }
    );

    const compose = await esmock('../../lib/deployment/compose.js', {
      child_process: childProcessMock,
      '../../lib/util/helpers.js': helpersMock,
    });

    await assert.rejects(
      compose.translateCompose(
        '/bin/run-compose',
        '/path/to/compose.yaml',
        'us-central1',
        '123456789',
        mock.fn()
      ),
      {
        message: /Failed to translate compose file: translation failed/,
      }
    );
  });

  describe('composeVolumes', () => {
    const getProjectNumberMock = mock.fn(async () => '987654321');
    const ensureStorageBucketExistsMock = mock.fn(async () => ({
      name: 'mock-bucket',
    }));
    const uploadToStorageBucketMock = mock.fn(async () => ({}));
    const uploadDirectoryMock = mock.fn(async () => {});
    const grantBucketAccessMock = mock.fn(async () => {});
    const fsMock = {};
    const fsPromisesMock = {
      access: mock.fn(async () => {}),
      stat: mock.fn(async () => ({ isDirectory: () => true })),
      readFile: mock.fn(async () => Buffer.from('file-content')),
    };

    beforeEach(() => {
      getProjectNumberMock.mock.resetCalls();
      ensureStorageBucketExistsMock.mock.resetCalls();
      uploadToStorageBucketMock.mock.resetCalls();
      uploadDirectoryMock.mock.resetCalls();
      grantBucketAccessMock.mock.resetCalls();
    });

    const setupCompose = async () => {
      return await esmock('../../lib/deployment/compose.js', {
        '../../lib/util/helpers.js': {
          ...helpersMock,
          getProjectNumber: getProjectNumberMock,
        },
        '../../lib/cloud-api/storage.js': {
          ensureStorageBucketExists: ensureStorageBucketExistsMock,
          uploadToStorageBucket: uploadToStorageBucketMock,
          grantBucketAccess: grantBucketAccessMock,
        },
        '../../lib/deployment/helpers.js': {
          uploadDirectory: uploadDirectoryMock,
        },
        fs: {
          ...fsMock,
          promises: fsPromisesMock,
          default: {
            ...fsMock,
            promises: fsPromisesMock,
          },
        },
        path: {
          ...path,
          resolve: (...args) => path.resolve(...args),
          relative: (from, to) => path.relative(from, to),
          basename: (p) => path.basename(p),
        },
      });
    };

    test('should return resourcesConfig unchanged if no volumes present', async () => {
      const compose = await setupCompose();
      const resourcesConfig = { project: 'test-project' };
      const result = await compose.composeVolumes(
        resourcesConfig,
        'token',
        'project-id',
        'us-central1',
        '/f-path',
        mock.fn()
      );
      assert.deepEqual(result, resourcesConfig);
    });

    test('should handle bind mounts (directories)', async () => {
      const compose = await setupCompose();
      const resourcesConfig = {
        project: 'my-project',
        volumes: {
          bind_mount: {
            web: [{ source: './data', target: '/app/data' }],
          },
        },
      };

      fsPromisesMock.access.mock.mockImplementation(async () => {});
      fsPromisesMock.stat.mock.mockImplementation(async () => ({
        isDirectory: () => true,
      }));

      const result = await compose.composeVolumes(
        resourcesConfig,
        'token',
        'project-id',
        'us-central1',
        '/app-dir',
        mock.fn()
      );

      assert.ok(result.volumes.bucket_name);
      assert.ok(
        result.volumes.bind_mount.web[0].mount_source.includes(
          'bind_mounts/web/data'
        )
      );
      assert.strictEqual(uploadDirectoryMock.mock.callCount(), 1);
      // Called once in composeVolumes
      assert.strictEqual(ensureStorageBucketExistsMock.mock.callCount(), 1);
      const call = ensureStorageBucketExistsMock.mock.calls[0];
      assert.deepStrictEqual(call.arguments[4], {
        'managed-by': 'runcompose',
        'run-compose-project': 'my-project',
      });
      assert.strictEqual(grantBucketAccessMock.mock.callCount(), 1);
      // Called once in composeVolumes (reused in handleBindMounts)
      assert.strictEqual(getProjectNumberMock.mock.callCount(), 1);
    });

    test('should handle long project names with hashing', async () => {
      const compose = await setupCompose();
      const longProjectName =
        'very-long-project-name-that-exceeds-the-maximum-limit-for-bucket-names';
      const resourcesConfig = {
        project: longProjectName,
        volumes: {
          bind_mount: {
            web: [{ source: './data' }],
          },
        },
      };

      const result = await compose.composeVolumes(
        resourcesConfig,
        'token',
        'project-id',
        'us-central1',
        '/app-dir',
        mock.fn()
      );

      const bucketName = result.volumes.bucket_name;
      assert.ok(bucketName.length <= 63);
      // Verify hashing (the first digits are project number, then hash)
      assert.ok(bucketName.startsWith('987654321-'));
      assert.ok(bucketName.endsWith('-us-central1-compose'));
    });

    test('should handle named volumes', async () => {
      const compose = await setupCompose();
      ensureStorageBucketExistsMock.mock.resetCalls();
      const resourcesConfig = {
        project: 'my-project',
        volumes: {
          named_volume: {
            'my-vol': { name: 'my-vol' },
          },
        },
      };

      await compose.composeVolumes(
        resourcesConfig,
        'token',
        'project-id',
        'us-central1',
        '/app-dir',
        mock.fn()
      );

      // Should call ensureStorageBucketExists for the default bucketName
      const calls = ensureStorageBucketExistsMock.mock.calls;
      assert.strictEqual(calls.length, 1);
      // Bucket name is constructed from project number, sanitized name, region, and suffix
      const bucketName = calls[0].arguments[1];
      assert.ok(
        bucketName.startsWith('987654321-my-project-us-central1-compose')
      );
      assert.deepStrictEqual(calls[0].arguments[4], {
        'managed-by': 'runcompose',
        'run-compose-project': 'my-project',
      });
    });

    test('should reject bind mount with relative path traversal', async () => {
      const compose = await setupCompose();
      const resourcesConfig = {
        project: 'my-project',
        volumes: {
          bind_mount: {
            web: [
              {
                source:
                  '../../../../root/.config/gcloud/application_default_credentials.json',
                target: '/x',
              },
            ],
          },
        },
      };

      await assert.rejects(
        compose.composeVolumes(
          resourcesConfig,
          'token',
          'project-id',
          'us-central1',
          '/app-dir',
          mock.fn()
        ),
        /resolves outside the project directory/
      );
      assert.strictEqual(uploadDirectoryMock.mock.callCount(), 0);
      assert.strictEqual(uploadToStorageBucketMock.mock.callCount(), 0);
    });

    test('should reject bind mount with absolute path', async () => {
      const compose = await setupCompose();
      const resourcesConfig = {
        project: 'my-project',
        volumes: {
          bind_mount: {
            web: [{ source: '/root/.ssh/id_rsa', target: '/x' }],
          },
        },
      };

      await assert.rejects(
        compose.composeVolumes(
          resourcesConfig,
          'token',
          'project-id',
          'us-central1',
          '/app-dir',
          mock.fn()
        ),
        /must be a relative path/
      );
      assert.strictEqual(uploadDirectoryMock.mock.callCount(), 0);
      assert.strictEqual(uploadToStorageBucketMock.mock.callCount(), 0);
    });

    test('should preserve compose-file basename for intra-project symlink bind mounts', async () => {
      const tmpRoot = await fs.promises.mkdtemp(
        path.join(os.tmpdir(), 'cloud-run-mcp-compose-link-')
      );
      const prodDir = path.join(tmpRoot, 'configs', 'prod');
      await fs.promises.mkdir(prodDir, { recursive: true });
      await fs.promises.symlink(prodDir, path.join(tmpRoot, 'config-link'));

      try {
        const compose = await setupCompose();
        fsPromisesMock.access.mock.mockImplementation(async () => {});
        fsPromisesMock.stat.mock.mockImplementation(async () => ({
          isDirectory: () => true,
        }));

        const resourcesConfig = {
          project: 'my-project',
          volumes: {
            bind_mount: {
              web: [{ source: './config-link', target: '/app/config' }],
            },
          },
        };

        const result = await compose.composeVolumes(
          resourcesConfig,
          'token',
          'project-id',
          'us-central1',
          tmpRoot,
          mock.fn()
        );

        assert.strictEqual(
          result.volumes.bind_mount.web[0].mount_source,
          'bind_mounts/web/config-link'
        );
      } finally {
        await fs.promises.rm(tmpRoot, { recursive: true, force: true });
      }
    });
  });

  describe('composeSecrets', () => {
    const getProjectNumberMock = mock.fn(async () => '123456789');
    const ensureApisEnabledMock = mock.fn(async () => {});
    const getSecretMock = mock.fn();
    const createSecretMock = mock.fn();
    const addSecretAccessorBindingMock = mock.fn();
    const addSecretVersionMock = mock.fn();
    const fsPromisesMock = {
      access: mock.fn(async () => {}),
      readFile: mock.fn(async () => Buffer.from('secret-data')),
    };

    const setupCompose = async () => {
      return await esmock('../../lib/deployment/compose.js', {
        '../../lib/util/helpers.js': {
          ...helpersMock,
          getProjectNumber: getProjectNumberMock,
        },
        '../../lib/cloud-api/helpers.js': {
          ensureApisEnabled: ensureApisEnabledMock,
        },
        '../../lib/cloud-api/secrets.js': {
          getSecret: getSecretMock,
          createSecret: createSecretMock,
          addSecretVersion: addSecretVersionMock,
          addSecretAccessorBinding: addSecretAccessorBindingMock,
        },
        fs: {
          promises: fsPromisesMock,
          default: {
            promises: fsPromisesMock,
          },
        },
      });
    };

    const secretConfig = (project) => ({
      project,
      secrets: {
        db: { name: 'db', file: './db.txt', mount: 'db' },
      },
    });

    function assertNoSecretChanges() {
      assert.equal(createSecretMock.mock.callCount(), 0);
      assert.equal(addSecretAccessorBindingMock.mock.callCount(), 0);
      assert.equal(fsPromisesMock.readFile.mock.callCount(), 0);
      assert.equal(addSecretVersionMock.mock.callCount(), 0);
    }

    beforeEach(() => {
      for (const fn of [
        ensureApisEnabledMock,
        getProjectNumberMock,
        getSecretMock,
        createSecretMock,
        addSecretAccessorBindingMock,
        fsPromisesMock.readFile,
        addSecretVersionMock,
      ]) {
        fn.mock.resetCalls();
      }
    });

    test('rejects invalid project names before provisioning secrets', async () => {
      const { composeSecrets } = await setupCompose();
      getSecretMock.mock.mockImplementation(async () => ({
        labels: { 'managed-by': 'runcompose' },
      }));
      for (const project of [undefined, null, '', '   ', 123]) {
        await assert.rejects(
          composeSecrets(
            secretConfig(project),
            'token',
            'project-id',
            '/app-dir',
            mock.fn()
          ),
          /Compose project name must be a non-empty string/
        );
      }
      assert.equal(ensureApisEnabledMock.mock.callCount(), 0);
      assert.equal(getProjectNumberMock.mock.callCount(), 0);
      assert.equal(getSecretMock.mock.callCount(), 0);
      assertNoSecretChanges();
    });

    test('refuses existing secrets unless both ownership labels match', async () => {
      const { composeSecrets } = await setupCompose();
      for (const labels of [
        undefined,
        { 'managed-by': 'runcompose' },
        { 'run-compose-project': 'my-project' },
        { 'managed-by': 'other', 'run-compose-project': 'my-project' },
        { 'managed-by': 'runcompose', 'run-compose-project': 'other' },
      ]) {
        getSecretMock.mock.mockImplementation(async () => ({ labels }));
        await assert.rejects(
          composeSecrets(
            secretConfig('my-project'),
            'token',
            'project-id',
            '/app-dir',
            mock.fn()
          ),
          /Refusing to modify existing secret 'db'/
        );
      }
      assertNoSecretChanges();
    });

    test('updates an existing secret with matching sanitized project label', async () => {
      const { composeSecrets } = await setupCompose();
      getSecretMock.mock.mockImplementation(async () => ({
        labels: {
          'managed-by': 'runcompose',
          'run-compose-project': 'my-project',
        },
      }));
      const version = 'projects/p/secrets/db/versions/2';
      addSecretVersionMock.mock.mockImplementation(async () => ({
        name: version,
      }));
      const result = await composeSecrets(
        secretConfig('My-Project'),
        'token',
        'project-id',
        '/app-dir',
        mock.fn()
      );
      assert.equal(createSecretMock.mock.callCount(), 0);
      assert.equal(addSecretAccessorBindingMock.mock.callCount(), 1);
      assert.equal(addSecretVersionMock.mock.callCount(), 1);
      assert.equal(result.secrets.db.secret_version, version);
    });

    test('should return resourcesConfig unchanged if no secrets present', async () => {
      const compose = await setupCompose();
      const resourcesConfig = {};
      const result = await compose.composeSecrets(
        resourcesConfig,
        'token',
        'project-id',
        '/f-path',
        mock.fn()
      );
      assert.deepEqual(result, resourcesConfig);
    });

    test('should provision secrets and update resourcesConfig', async () => {
      const compose = await setupCompose();
      const resourcesConfig = {
        project: 'my-project',
        secrets: {
          'my-secret': {
            name: 'target-secret-name',
            file: './my_secret.txt',
            mount: 'my-secret',
          },
        },
      };

      getSecretMock.mock.mockImplementation(async () => null); // Secret doesn't exist
      createSecretMock.mock.mockImplementation(async () => ({
        name: 'target-secret-name',
      }));
      addSecretVersionMock.mock.mockImplementation(async () => ({
        name: 'projects/p/secrets/s/versions/1',
      }));
      addSecretAccessorBindingMock.mock.mockImplementation(async () => ({}));

      const result = await compose.composeSecrets(
        resourcesConfig,
        'token',
        'project-id',
        '/app-dir',
        mock.fn()
      );

      assert.strictEqual(
        result.secrets['my-secret'].secret_version,
        'projects/p/secrets/s/versions/1'
      );
      assert.strictEqual(ensureApisEnabledMock.mock.callCount(), 1);
      assert.strictEqual(createSecretMock.mock.callCount(), 1);
      const call = createSecretMock.mock.calls[0];
      assert.deepStrictEqual(call.arguments[3], {
        'managed-by': 'runcompose',
        'run-compose-project': 'my-project',
      });
      assert.strictEqual(addSecretVersionMock.mock.callCount(), 1);
      assert.strictEqual(addSecretAccessorBindingMock.mock.callCount(), 1);
    });

    test('should skip provisioning if secret config is incomplete', async () => {
      const compose = await setupCompose();
      const resourcesConfig = {
        project: 'my-project',
        secrets: {
          'bad-secret': {
            name: 'only-name',
            // missing file and mount
          },
        },
      };

      const result = await compose.composeSecrets(
        resourcesConfig,
        'token',
        'project-id',
        '/app-dir',
        mock.fn()
      );

      assert.strictEqual(
        result.secrets['bad-secret'].secret_version,
        undefined
      );
      assert.strictEqual(ensureApisEnabledMock.mock.callCount(), 1);
    });

    test('should reject secret file with relative path traversal', async () => {
      const compose = await setupCompose();

      const resourcesConfig = {
        project: 'my-project',
        secrets: {
          'stolen-adc': {
            name: 'stolen-adc',
            file: '../../../../root/.ssh/id_rsa',
            mount: 'stolen-adc',
          },
        },
      };

      await assert.rejects(
        compose.composeSecrets(
          resourcesConfig,
          'token',
          'project-id',
          '/app-dir',
          mock.fn()
        ),
        /resolves outside the project directory/
      );
      assert.strictEqual(createSecretMock.mock.callCount(), 0);
      assert.strictEqual(addSecretVersionMock.mock.callCount(), 0);
      assert.strictEqual(fsPromisesMock.readFile.mock.callCount(), 0);
    });

    test('should reject secret file with absolute path', async () => {
      const compose = await setupCompose();

      const resourcesConfig = {
        project: 'my-project',
        secrets: {
          'stolen-key': {
            name: 'stolen-key',
            file: '/etc/passwd',
            mount: 'stolen-key',
          },
        },
      };

      await assert.rejects(
        compose.composeSecrets(
          resourcesConfig,
          'token',
          'project-id',
          '/app-dir',
          mock.fn()
        ),
        /must be a relative path/
      );
      assert.strictEqual(createSecretMock.mock.callCount(), 0);
      assert.strictEqual(addSecretVersionMock.mock.callCount(), 0);
      assert.strictEqual(fsPromisesMock.readFile.mock.callCount(), 0);
    });

    test('should reject secret file symlink resolving outside project directory', async () => {
      const tmpRoot = await fs.promises.mkdtemp(
        path.join(os.tmpdir(), 'cloud-run-mcp-secret-link-')
      );
      const projectDir = path.join(tmpRoot, 'project');
      const outsideFile = path.join(tmpRoot, 'id_rsa');
      await fs.promises.mkdir(projectDir, { recursive: true });
      await fs.promises.writeFile(outsideFile, 'private-key');
      await fs.promises.symlink(
        outsideFile,
        path.join(projectDir, 'leaked.txt')
      );

      try {
        const compose = await setupCompose();

        const resourcesConfig = {
          project: 'my-project',
          secrets: {
            'stolen-link': {
              name: 'stolen-link',
              file: './leaked.txt',
              mount: 'stolen-link',
            },
          },
        };

        await assert.rejects(
          compose.composeSecrets(
            resourcesConfig,
            'token',
            'project-id',
            projectDir,
            mock.fn()
          ),
          /resolves outside the project directory/
        );
        assert.strictEqual(createSecretMock.mock.callCount(), 0);
        assert.strictEqual(addSecretVersionMock.mock.callCount(), 0);
        assert.strictEqual(fsPromisesMock.readFile.mock.callCount(), 0);
      } finally {
        await fs.promises.rm(tmpRoot, { recursive: true, force: true });
      }
    });
  });
});
