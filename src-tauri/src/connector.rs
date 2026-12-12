//! Verbindung zwischen PowerSync und Supabase.

use std::sync::{Arc, RwLock};

use async_trait::async_trait;
use futures::TryStreamExt;
use powersync::error::PowerSyncError;
use powersync::{Authenticator, CrudEntry, MutationUploader, PowerSyncDatabase, UpdateType};
use reqwest::{Method, StatusCode};
use serde::Deserialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Runtime};

/// Tabellen, die hochgeladen werden dürfen. Alles andere wird verworfen.
const UPLOAD_TABLES: &[&str] = &[
    "workspaces",
    "workspace_members",
    "folders",
    "pages",
    "page_updates",
    "tasks",
    "shares",
    "comments",
    "page_members",
    "page_contributors",
];

/// Wird von JavaScript nach jedem Login und Token-Refresh gesetzt.
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub access_token: String,
    pub supabase_url: String,
    pub anon_key: String,
    pub powersync_url: String,
}

pub struct SessionState(pub Arc<RwLock<Option<Session>>>);

fn err(msg: impl Into<String>) -> PowerSyncError {
    PowerSyncError::upload_error(std::io::Error::other(msg.into()))
}

fn current(session: &RwLock<Option<Session>>) -> Result<Session, PowerSyncError> {
    session
        .read()
        .unwrap()
        .clone()
        .ok_or_else(|| err("Nicht angemeldet"))
}

// --- Download: Token für den PowerSync-Service -------------------------------------------

pub struct SupabaseAuthenticator<R: Runtime> {
    app: AppHandle<R>,
    session: Arc<RwLock<Option<Session>>>,
}

impl<R: Runtime> SupabaseAuthenticator<R> {
    pub fn new(app: AppHandle<R>, session: Arc<RwLock<Option<Session>>>) -> Self {
        Self { app, session }
    }
}

#[async_trait]
impl<R: Runtime> Authenticator for SupabaseAuthenticator<R> {
    async fn resolve_credentials(&self) -> Result<Arc<String>, PowerSyncError> {
        Ok(Arc::new(current(&self.session)?.access_token))
    }

    fn invalidate_credentials(&self) {
        // Das Frontend erneuert daraufhin die Supabase-Session und ruft `set_session` auf.
        let _ = self.app.emit("kauz://token-invalid", ());
    }
}

// --- Upload: lokale Änderungen per PostgREST nach Supabase --------------------------------

pub struct SupabaseUploader<R: Runtime> {
    app: AppHandle<R>,
    db: PowerSyncDatabase,
    session: Arc<RwLock<Option<Session>>>,
    client: reqwest::Client,
}

impl<R: Runtime> SupabaseUploader<R> {
    pub fn new(
        app: AppHandle<R>,
        db: PowerSyncDatabase,
        session: Arc<RwLock<Option<Session>>>,
        client: reqwest::Client,
    ) -> Self {
        Self { app, db, session, client }
    }

    async fn upload_entry(&self, s: &Session, entry: &CrudEntry) -> Result<(), PowerSyncError> {
        if !UPLOAD_TABLES.contains(&entry.table.as_str()) {
            log::warn!("Upload für unbekannte Tabelle {} verworfen", entry.table);
            return Ok(());
        }

        let base = format!("{}/rest/v1/{}", s.supabase_url.trim_end_matches('/'), entry.table);
        let (method, url, body) = match entry.update_type {
            UpdateType::Put => {
                let mut row = entry.data.clone().unwrap_or_default();
                row.insert("id".into(), Value::String(entry.id.clone()));
                (Method::POST, base, Some(Value::Object(row)))
            }
            UpdateType::Patch => (
                Method::PATCH,
                format!("{base}?id=eq.{}", entry.id),
                Some(Value::Object(entry.data.clone().unwrap_or_default())),
            ),
            UpdateType::Delete => (Method::DELETE, format!("{base}?id=eq.{}", entry.id), None),
        };

        let mut req = self
            .client
            .request(method, url)
            .header("apikey", &s.anon_key)
            .bearer_auth(&s.access_token)
            .header("Prefer", "return=minimal,resolution=merge-duplicates");
        if let Some(body) = body {
            req = req.json(&body);
        }

        let res = req.send().await?;
        let status = res.status();
        if status.is_success() {
            return Ok(());
        }

        let text = res.text().await.unwrap_or_default();
        if status == StatusCode::UNAUTHORIZED || status.is_server_error() {
            // Später erneut versuchen (Token abgelaufen, Server down …).
            return Err(err(format!("{status}: {text}")));
        }

        // 4xx (z. B. RLS-Verletzung): nicht wiederholbar. Verwerfen, damit die Queue
        // nicht dauerhaft hängt. Der Server-Stand gewinnt beim nächsten Sync.
        let msg = format!("Upload verworfen ({status}) {} {}: {text}", entry.table, entry.id);
        log::error!("{msg}");
        let _ = self.app.emit("kauz://upload-rejected", msg);
        Ok(())
    }
}

#[async_trait]
impl<R: Runtime> MutationUploader for SupabaseUploader<R> {
    async fn upload(&self) -> Result<(), PowerSyncError> {
        let session = current(&self.session)?;
        let mut transactions = self.db.crud_transactions();
        while let Some(tx) = transactions.try_next().await? {
            for entry in &tx.crud {
                self.upload_entry(&session, entry).await?;
            }
            tx.complete().await?;
        }
        Ok(())
    }
}
