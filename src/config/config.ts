import dotenv from 'dotenv';
import path from 'path';

dotenv.config();

const nodeEnv = process.env.NODE_ENV || 'development';

// Never sign tokens with a guessable default in production.
if (nodeEnv === 'production' && !process.env.JWT_SECRET) {
    throw new Error('JWT_SECRET must be set when NODE_ENV=production');
}

export const config = {
    systemName: process.env.SYSTEM_NAME || 'SQUAD_POS',
    systemLogo: process.env.SYSTEM_LOGO || '/assets/logo.png',
    port: parseInt(process.env.PORT || '3000', 10),
    nodeEnv,
    isDev: process.env.NODE_ENV === 'development',
    jwtSecret: process.env.JWT_SECRET || 'dev-only-insecure-secret',
};
