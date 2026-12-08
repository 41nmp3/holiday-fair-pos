// =====================================================================
// Supabase の接続設定（README の「手順4」を見て、下の2つの値を書き換えてください）
//
// ここに入れてよいのは「公開しても問題ない値」だけです。
//   - SUPABASE_URL ............ Project URL（https://xxxx.supabase.co）
//   - SUPABASE_PUBLISHABLE_KEY  Publishable key（sb_publishable_ で始まる）
// secret key / service_role key、パスコード、パスワードは絶対に書かないこと。
// =====================================================================
window.APP_CONFIG = {
  SUPABASE_URL: 'https://YOUR-PROJECT-REF.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_REPLACE_ME',

  // Supabase > Authentication > Users で作る2つのログイン用アカウント。
  // 変える場合は supabase/schema.sql の app_accounts も同じメールに変えること。
  TEAM_EMAIL: 'team@holiday-fair.invalid',
  ADMIN_EMAIL: 'admin@holiday-fair.invalid',
};
