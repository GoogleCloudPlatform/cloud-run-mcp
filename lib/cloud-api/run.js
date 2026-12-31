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

import protofiles from 'google-proto-files';
import {
  getRunClient,
  getServiceUsageClient,
  getLoggingClient,
} from '../clients.js';
import { callWithRetry, ensureApisEnabled } from './helpers.js';
import { logAndProgress } from '../util/helpers.js';

const INVOKER_ROLE = 'roles/run.invoker';
const PUBLIC_MEMBER = 'allUsers';

async function listCloudRunLocations(projectId, accessToken) {
  const listLocationsRequest = {
    name: `projects/${projectId}`,
  };

  const availableLocations = [];
  try {
    const runClient = await getRunClient(projectId, accessToken);
    console.log('Listing Cloud Run supported locations:');
    const iterable = runClient.listLocationsAsync(listLocationsRequest);
    for await (const location of iterable) {
      if (location.labels.initialized) {
        console.log(`${location.locationId}: ${location.name}`);
        availableLocations.push(location.locationId);
      }
    }
  } catch (err) {
    console.error('Error listing locations:', err);
    throw err;
  }
  return availableLocations;
}

/**
 * Lists all Cloud Run services in a given project.
 * @param {string} projectId - The Google Cloud project ID.
 * @returns {Promise<object>} - A promise that resolves to an object mapping region to list of service objects in that region.
 */
export async function listServices(projectId, accessToken) {
  const runClient = await getRunClient(projectId, accessToken);

  await ensureApisEnabled(projectId, ['run.googleapis.com'], accessToken);
  const locations = await listCloudRunLocations(projectId, accessToken);

  const allServices = {};
  for (const location of locations) {
    const parent = runClient.locationPath(projectId, location);

    try {
      console.log(
        `Listing Cloud Run services in project ${projectId}, location ${location}...`
      );
      const [services] = await callWithRetry(
        () => runClient.listServices({ parent }),
        'listServices'
      );
      allServices[location] = services;
    } catch (error) {
      console.error(`Error listing Cloud Run services:`, error);
      throw error;
    }
  }
  return allServices;
}

/**
 * Gets details for a specific Cloud Run service.
 * @param {string} projectId - The Google Cloud project ID.
 * @param {string} location - The Google Cloud location (e.g., 'europe-west1').
 * @param {string} serviceId - The ID of the Cloud Run service.
 * @returns {Promise<object>} - A promise that resolves to the service object.
 */
export async function getService(projectId, location, serviceId, accessToken) {
  const runClient = await getRunClient(projectId, accessToken);

  const servicePath = runClient.servicePath(projectId, location, serviceId);

  try {
    console.log(
      `Getting details for Cloud Run service ${serviceId} in project ${projectId}, location ${location}...`
    );
    const [service] = await callWithRetry(
      () => runClient.getService({ name: servicePath }),
      'getService'
    );
    return service;
  } catch (error) {
    console.error(
      `Error getting details for Cloud Run service ${serviceId}:`,
      error
    );
    // Check if the error is a "not found" error (gRPC code 5)
    if (error.code === 5) {
      console.log(`Cloud Run service ${serviceId} not found.`);
      return null; // Or throw a custom error, or handle as needed
    }
    throw error; // Re-throw other errors
  }
}

/**
 * Fetches a paginated list of logs for a specific Cloud Run service.
 * @param {string} projectId - The Google Cloud project ID.
 * @param {string} location - The Google Cloud location (e.g., 'europe-west1').
 * @param {string} serviceId - The ID of the Cloud Run service.
 * @param {string} [accessToken] - Access token for authentication.
 * @param {{pageToken: string, startTime: string}} [requestOptions] - Cursor returned by the preceding call.
 * @returns {Promise<{logs: string, requestOptions: object | undefined }>} - A promise that resolves to an object with log entries and a token for the next page.
 */
export async function getServiceLogs(
  projectId,
  location,
  serviceId,
  accessToken,
  requestOptions
) {
  try {
    const LOG_SEVERITY = 'DEFAULT'; // e.g., 'DEFAULT', 'INFO', 'WARNING', 'ERROR'
    const PAGE_SIZE = 100; // Number of log entries to retrieve per page

    if (
      typeof serviceId !== 'string' ||
      !/^[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(serviceId)
    ) {
      throw new Error(`Invalid Cloud Run service ID: ${serviceId}`);
    }
    if (typeof location !== 'string' || !/^[a-z0-9-]+$/.test(location)) {
      throw new Error(`Invalid Cloud Run location: ${location}`);
    }
    const loggingClient = await getLoggingClient(projectId, accessToken);
    const escapeFilterValue = (val) =>
      String(val).replace(/\\/g, '\\\\').replace(/"/g, '\\"');

    // Pin the SDK's default 24-hour window so each page uses the same query.
    const startTime = new Date(
      requestOptions?.startTime ?? Date.now() - 24 * 60 * 60 * 1000
    ).toISOString();
    const filter = `resource.type="cloud_run_revision"
                    resource.labels.service_name="${escapeFilterValue(serviceId)}"
                    resource.labels.location="${escapeFilterValue(location)}"
                    timestamp >= "${startTime}"
                    severity>=${LOG_SEVERITY}`;

    console.log(
      `Fetching logs for Cloud Run service ${serviceId} in project ${projectId}, location ${location}...`
    );

    // Never merge SDK request options into the validated query.
    const options = {
      filter,
      orderBy: 'timestamp desc', // Get the latest logs first
      pageSize: PAGE_SIZE,
      autoPaginate: false,
    };
    if (requestOptions?.pageToken) {
      options.pageToken = requestOptions.pageToken;
    }

    // getEntries returns the entries and the full API response
    const [entries, , apiResponse] = await callWithRetry(
      () => loggingClient.getEntries(options),
      'getEntries'
    );

    const formattedLogLines = entries
      .map((entry) => formatLogEntry(entry))
      .join('\n');

    const nextOptions = apiResponse?.nextPageToken
      ? { pageToken: apiResponse.nextPageToken, startTime }
      : undefined;

    return {
      logs: formattedLogLines,
      requestOptions: nextOptions,
    };
  } catch (error) {
    console.error(
      `Error fetching logs for Cloud Run service ${serviceId}:`,
      error
    );
    throw error;
  }
}

/**
 * Formats a single log entry for display.
 * @param {object} entry - A log entry object from the Cloud Logging API.
 * @returns {string} - A formatted string representation of the log entry.
 */
function formatLogEntry(entry) {
  const timestampStr = entry.metadata.timestamp.toISOString() || 'N/A';
  const severity = entry.metadata.severity || 'N/A';
  let responseData = '';
  if (entry.metadata.httpRequest) {
    const responseMethod = entry.metadata.httpRequest.requestMethod;
    const responseCode = entry.metadata.httpRequest.status;
    const requestUrl = entry.metadata.httpRequest.requestUrl;
    const responseSize = entry.metadata.httpRequest.responseSize;
    responseData = `HTTP Request: ${responseMethod} StatusCode: ${responseCode} ResponseSize: ${responseSize} Byte - ${requestUrl}`;
  }

  let data = '';
  if (entry.data && entry.data.value) {
    const protopath = protofiles.getProtoPath(
      '../google/cloud/audit/audit_log.proto'
    );
    const root = protofiles.loadSync(protopath);
    const type = root.lookupType('google.cloud.audit.AuditLog');
    const value = type.decode(entry.data.value);
    data = `${value.methodName}: ${value.status?.message || ''}${value.authenticationInfo?.principalEmail || ''}`;
  } else if (entry.data) {
    data = entry.data;
  }
  return `[${timestampStr}] [${severity}] ${responseData} ${data}`;
}

/**
 * Checks if a Cloud Run service already exists.
 *
 * @async
 * @param {object} context - The context object containing clients and other parameters.
 * @param {string} projectId - The Google Cloud project ID.
 * @param {string} location - The Google Cloud region where the service is located.
 * @param {string} serviceId - The ID of the Cloud Run service.
 * @param {function(object): void} [progressCallback] - Optional callback for progress updates.
 * @returns {Promise<boolean>} A promise that resolves to true if the service exists, false otherwise.
 * @throws {Error} If there's an error checking the service (other than not found).
 */
export async function checkCloudRunServiceExists(
  projectId,
  location,
  serviceId,
  accessToken,
  progressCallback
) {
  const runClient = await getRunClient(projectId, accessToken);
  const servicePath = runClient.servicePath(projectId, location, serviceId);
  try {
    await callWithRetry(
      () => runClient.getService({ name: servicePath }),
      `getService ${serviceId}`
    );
    await logAndProgress(
      `Cloud Run service ${serviceId} already exists.`,
      progressCallback
    );
    return true;
  } catch (error) {
    if (error.code === 5) {
      await logAndProgress(
        `Cloud Run service ${serviceId} does not exist.`,
        progressCallback
      );
      return false;
    }
    const errorMessage = `Error checking Cloud Run service ${serviceId}: ${error.message}`;
    console.error(`Error checking Cloud Run service ${serviceId}:`, error);
    await logAndProgress(errorMessage, progressCallback, 'error');
    throw error;
  }
}

/**
 * Sets public access (allUsers) for a Cloud Run service by assigning the 'roles/run.invoker' role.
 *
 * @async
 * @param {string} projectId - The Google Cloud project ID.
 * @param {string} location - The Google Cloud region.
 * @param {string} serviceId - The ID of the Cloud Run service.
 * @param {string} accessToken - Access token for authentication.
 * @param {function(object): void} [progressCallback] - Optional callback for progress updates.
 * @returns {Promise<void>} A promise that resolves when the IAM policy is successfully set.
 * @throws {Error} If there's an error setting the IAM policy.
 */
export async function setServicePublicAccess(
  projectId,
  location,
  serviceId,
  accessToken,
  progressCallback
) {
  const runClient = await getRunClient(projectId, accessToken);
  const resource = runClient.servicePath(projectId, location, serviceId);

  try {
    await logAndProgress(
      `Setting public access for service ${serviceId}...`,
      progressCallback
    );
    // For Cloud Run v2, we should use getIamPolicy then merge or just set.
    // Given this is usually for fresh deployments or simple public services,
    // we set it directly.
    await callWithRetry(async () => {
      const [policy] = await runClient.getIamPolicy({ resource });

      // Find existing invoker binding or create a new one
      let invokerBinding = policy.bindings.find((b) => b.role === INVOKER_ROLE);
      if (!invokerBinding) {
        invokerBinding = { role: INVOKER_ROLE, members: [] };
        policy.bindings.push(invokerBinding);
      }

      // Add public member if not present
      if (!invokerBinding.members.includes(PUBLIC_MEMBER)) {
        invokerBinding.members.push(PUBLIC_MEMBER);
      }

      // Set the updated policy
      await runClient.setIamPolicy({ resource, policy });
    }, 'run.setIamPolicy');

    await logAndProgress(
      `Public access set successfully for service ${serviceId}.`,
      progressCallback
    );
  } catch (error) {
    console.error(`Error setting public access for ${serviceId}:`, error);
    throw error;
  }
}
