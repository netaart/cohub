import { configuredConnectors, CONNECTIONS_RENEW_JOB, connectionsChangedEvent, createConnections, createConnectionsSecretBox, oauthClients } from "@cohub/core/connections";
import { createLogger } from "@cohub/infra/logging";
import { readListenerHealth } from "@cohub/protocol/gateway";
import { REALTIME_OUTBOUND_CHANNEL } from "@cohub/protocol/realtime";
import { config } from "../../../config.js";
import { db } from "../../../db.js";
import { redisCommandClient } from "../../../redis.js";
import { registerSystemJob } from "../../registry.js";

const logger = createLogger({ serviceName: "cohub-worker" });

const connections = createConnections({
  db,
  box: createConnectionsSecretBox(config.appEncryptionKey),
  connectors: configuredConnectors(config),
  clients: oauthClients({
    google: [config.googleConnectorClientId, config.googleConnectorClientSecret],
    discord: [config.discordClientId, config.discordClientSecret],
    github: [config.githubClientId, config.githubClientSecret],
  }),
  onChanged: (userId) => {
    void connectionsChangedEvent(connections, userId)
      .then((event) => redisCommandClient.publish(REALTIME_OUTBOUND_CHANNEL, JSON.stringify(event)))
      .catch((error) => logger.warn("[Connections] failed to publish change", { userId, error }));
  },
  health: (connectionIds) => readListenerHealth(redisCommandClient, connectionIds),
});

registerSystemJob(CONNECTIONS_RENEW_JOB, () => connections.renewDue((connection, error) => {
  logger.warn("[Connections] renewal failed", {
    connectionId: connection.id,
    connector: connection.connector,
    error: error instanceof Error ? error.message : String(error),
  });
}));
