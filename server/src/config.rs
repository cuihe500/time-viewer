use std::env;
use std::path::PathBuf;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StorageConfig {
    Postgres { database_url: String },
    Sqlite { data_dir: PathBuf },
}

#[derive(Debug, Clone)]
pub struct AppConfig {
    pub host: String,
    pub port: u16,
    pub storage: StorageConfig,
    pub allow_open_register: bool,
    pub cookie_secure: bool,
    pub session_ttl_days: i64,
    pub app_version: String,
}

impl AppConfig {
    pub fn from_env() -> Result<Self, String> {
        let host = env::var("APP_HOST").unwrap_or_else(|_| "0.0.0.0".to_string());
        let port = env::var("APP_PORT")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .map(|v| {
                v.parse::<u16>()
                    .map_err(|_| format!("无效的 APP_PORT：{v}"))
            })
            .transpose()?
            .unwrap_or(8080);

        let database_url = env::var("DATABASE_URL")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());
        let storage_driver = env::var("STORAGE_DRIVER")
            .ok()
            .map(|v| v.trim().to_ascii_lowercase())
            .filter(|v| !v.is_empty());
        let data_dir = env::var("DATA_DIR")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("./data"));

        let storage = match storage_driver.as_deref() {
            Some("postgres" | "postgresql" | "pg") => {
                let url = database_url
                    .ok_or_else(|| "STORAGE_DRIVER=postgres 需要配置 DATABASE_URL".to_string())?;
                StorageConfig::Postgres { database_url: url }
            }
            Some("sqlite") => {
                let dir = database_url
                    .as_deref()
                    .and_then(|u| u.strip_prefix("sqlite://"))
                    .map(PathBuf::from)
                    .unwrap_or(data_dir);
                StorageConfig::Sqlite { data_dir: dir }
            }
            Some(other) => {
                return Err(format!(
                    "不支持的 STORAGE_DRIVER：{other}（仅支持 postgres 或 sqlite）"
                ));
            }
            None => match database_url {
                Some(url) if url.starts_with("postgres://") || url.starts_with("postgresql://") => {
                    StorageConfig::Postgres { database_url: url }
                }
                Some(url) if url.starts_with("sqlite://") => StorageConfig::Sqlite {
                    data_dir: PathBuf::from(url.trim_start_matches("sqlite://")),
                },
                Some(other) => {
                    return Err(format!(
                        "无法识别 DATABASE_URL 协议头：{other}（支持 postgres://、postgresql:// 或 sqlite://）"
                    ));
                }
                None => StorageConfig::Sqlite { data_dir },
            },
        };

        let app_env = env::var("APP_ENV")
            .unwrap_or_else(|_| "development".to_string())
            .to_ascii_lowercase();
        let allow_open_register = env::var("ALLOW_OPEN_REGISTER")
            .ok()
            .map(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"))
            .unwrap_or(false);
        let cookie_secure = env::var("COOKIE_SECURE")
            .ok()
            .map(|v| matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes"))
            .unwrap_or(app_env == "production");
        let session_ttl_days = env::var("SESSION_TTL_DAYS")
            .ok()
            .and_then(|v| v.parse::<i64>().ok())
            .map(|d| d.clamp(1, 365))
            .unwrap_or(30);
        let app_version = env::var("APP_VERSION")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| {
                option_env!("APP_VERSION")
                    .filter(|v| !v.trim().is_empty())
                    .unwrap_or(env!("CARGO_PKG_VERSION"))
                    .to_string()
            });

        Ok(Self {
            host,
            port,
            storage,
            allow_open_register,
            cookie_secure,
            session_ttl_days,
            app_version,
        })
    }
}
