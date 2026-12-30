import { createServer } from 'node:http';
import { createApp } from './app.js';
import { createDatabase } from './config/database.js';
import { EnvironmentError, loadEnv } from './config/env.js';

function startServer() {
  const env = loadEnv();
  const database = createDatabase(
    env.databaseUrl,
    env.customerCrmEnabled,
    env.staffRoomsEnabled,
    env.appointmentsEnabled,
  );
  let shuttingDown = false;

  const app = createApp({
    environment: env.nodeEnv,
    corsOrigins: env.corsOrigins,
    mediaOrigins: env.mediaOrigins,
    customerCrmEnabled: env.customerCrmEnabled,
    staffRoomsEnabled: env.staffRoomsEnabled,
    appointmentsEnabled: env.appointmentsEnabled,
    prisma: database.client,
    checkReadiness: async () => {
      if (shuttingDown) {
        return false;
      }

      const connected = await database.checkConnection();
      return connected && !shuttingDown;
    },
  });
  const server = createServer(
    { headersTimeout: 10_000, requestTimeout: 30_000 },
    app,
  );

  function shutdown() {
    if (shuttingDown) {
      return;
    }

    shuttingDown = true;
    const deadline = setTimeout(() => {
      console.error(JSON.stringify({ event: 'shutdown_timeout' }));
      process.exit(1);
    }, 20_000);

    server.close(() => {
      void database
        .disconnect()
        .catch(() => {
          console.error(
            JSON.stringify({ event: 'database_disconnect_failed' }),
          );
          process.exitCode = 1;
        })
        .finally(() => clearTimeout(deadline));
    });
  }

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  server.once('error', () => {
    console.error(JSON.stringify({ event: 'http_server_error' }));
    process.exitCode = 1;
    shutdown();
  });

  server.listen(env.port, '0.0.0.0', () => {
    console.info(
      JSON.stringify({ event: 'http_server_listening', port: env.port }),
    );

    if (!env.databaseUrl) {
      console.warn(JSON.stringify({ event: 'database_url_placeholder' }));
      return;
    }

    void database.checkConnection().then((connected) => {
      if (shuttingDown) {
        return;
      }

      if (connected) {
        console.info(JSON.stringify({ event: 'database_connected' }));
      } else {
        console.warn(
          JSON.stringify({ event: 'database_connection_unavailable' }),
        );
      }
    });
  });
}

try {
  startServer();
} catch (error) {
  console.error(
    JSON.stringify({
      event: 'startup_failed',
      message:
        error instanceof EnvironmentError
          ? error.message
          : 'Unable to start the server.',
    }),
  );
  process.exitCode = 1;
}
