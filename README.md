# ÉTERNEL

Restaurant booking platform for two-person dining in Nizhny Novgorod.

## Supabase project

Project ref: `ctipekgzdbnlrtqexabn`

- Database schema and RLS policies are provisioned in Supabase.
- Public media bucket: `eternel-media`.
- Booking API: `/functions/v1/booking-api`.
- Telegram admin webhook: `/functions/v1/telegram-admin`.

## Telegram admin webhook secrets

Set these secrets in Supabase Dashboard → Edge Functions → Secrets:

- `TELEGRAM_BOT_TOKEN` — token issued by BotFather.
- `TELEGRAM_WEBHOOK_SECRET` — random secret string (1–256 chars, use letters, digits, underscore or hyphen).
- `TELEGRAM_ADMIN_IDS` — comma-separated numeric Telegram user IDs authorized to use the admin bot.

The webhook checks Telegram's `X-Telegram-Bot-Api-Secret-Token` header and then checks the sender's numeric Telegram ID against `TELEGRAM_ADMIN_IDS`. Never put the bot token or service-role key in frontend code or commit them to this repository.

After setting the secrets, register the webhook with Telegram:

```text
https://api.telegram.org/bot<BOT_TOKEN>/setWebhook?url=https://ctipekgzdbnlrtqexabn.supabase.co/functions/v1/telegram-admin&secret_token=<TELEGRAM_WEBHOOK_SECRET>
```

The current bot menu provides booking lists, manual attendance/no-show marking, table overview, basic statistics and settings overview. Further editing workflows are added incrementally.
