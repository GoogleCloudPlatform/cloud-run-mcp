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

export const DEPLOYMENT_CONFIG = {
  REPO_NAME: 'mcp-cloud-run-deployments',
  IMAGE_TAG: 'latest',
  LABEL_CREATED_BY: 'cloud-run-mcp',
  DEFAULT_NODE_BASE_IMAGE: 'nodejs22',
  DEFAULT_PYTHON_BASE_IMAGE: 'python314',
  NO_BUILD_IMAGE_TYPE: 'scratch',
};

export const TEMP_PATHS = {
  BASE: '.cloud-run-mcp',
  SUBDIR: 'source',
  BIN_SUBDIR: 'bin',
};

export const REQUIRED_APIS = {
  SOURCE_DEPLOY: [
    'serviceusage.googleapis.com',
    'iam.googleapis.com',
    'storage.googleapis.com',
    'cloudbuild.googleapis.com',
    'artifactregistry.googleapis.com',
    'run.googleapis.com',
  ],
  IMAGE_DEPLOY: ['serviceusage.googleapis.com', 'run.googleapis.com'],
};

export const DEPLOYMENT_TYPES = {
  NO_BUILD: 'no-build',
  IMAGE: 'image',
  WITH_BUILD: 'with-build',
};

export const RUNTIMES = {
  NODEJS: 'nodejs',
  PYTHON: 'python',
};

export const MAX_ALLOWED_DIRECT_SOURCE_SIZE_BYTES = 250 * 1024 * 1024; // 250 MiB

export const RUN_COMPOSE = {
  BIN: 'run-compose',
  VERSION: '1.0.0',
  LABEL_MANAGED_BY: 'managed-by',
  LABEL_MANAGED_BY_VALUE: 'runcompose',
  LABEL_PROJECT: 'run-compose-project',
};

export const INGRESS_ANNOTATION = 'run.googleapis.com/ingress';

export const INGRESS_V2_TO_V1 = {
  INGRESS_TRAFFIC_ALL: 'all',
  INGRESS_TRAFFIC_INTERNAL_ONLY: 'internal',
  INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER: 'internal-and-cloud-load-balancing',
  INGRESS_TRAFFIC_NONE: 'none',
};
