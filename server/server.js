import app from './src/app.js';
import { env } from './src/config/env.js';

app.listen(env.PORT, () => {
  console.log(`[Kudla360 API] Running on port ${env.PORT} (${env.NODE_ENV})`);
});
