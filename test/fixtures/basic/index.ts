const databaseUrl = process.env.DATABASE_URL;
const apiKey = process.env["API_KEY"];
const region = import.meta.env.VITE_REGION;
const dynamicName = "FEATURE_FLAG";
const flag = process.env[dynamicName];
void [databaseUrl, apiKey, region, flag];
const paymentSecret = process.env.STRIPE_SECRET_KEY;
void paymentSecret;
