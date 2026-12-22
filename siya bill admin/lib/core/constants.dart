class AppConstants {
  // Supabase Configuration (Siyabillpro)
  static const String supabaseUrl = String.fromEnvironment(
    'SUPABASE_URL',
    defaultValue: 'https://zqatplurzspvszsnnwvn.supabase.co',
  );
  
  static const String supabaseAnonKey = String.fromEnvironment(
    'SUPABASE_ANON_KEY',
    defaultValue: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpxYXRwbHVyenNwdnN6c25ud3ZuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc5MTUxMjIsImV4cCI6MjExMzQ5MTEyMn0.AdQa85h4E1nH8j1RajOfv2pU9V_HcGc8E-Hf_qsl8Yg',
  );
  
  static const String adminEmail = 'gudduk483@gmail.com';
}
