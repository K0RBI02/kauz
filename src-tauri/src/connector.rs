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

/// Result for one change. Everything that may still work later is an `Err` instead.
enum Outcome {
    Done,
    Rejected { status: u16, message: String },
}

/// These say nothing about the change itself: token expired, timeout, too many requests, server down.
fn try_again(status: StatusCode) -> bool {
    status.is_server_error() || matches!(status.as_u16(), 401 | 408 | 425 | 429)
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

    fn request(&self, s: &Session, method: Method, path: &str) -> reqwest::RequestBuilder {
        self.client
            .request(method, format!("{}/rest/v1/{path}", s.supabase_url.trim_end_matches('/')))
            .header("apikey", &s.anon_key)
            .bearer_auth(&s.access_token)
    }

    /// Without approval (second factor) the server refuses everything, whatever the change is.
    async fn session_approved(&self, s: &Session) -> Result<bool, PowerSyncError> {
        let res = self
            .request(s, Method::POST, "rpc/session_ok")
            .json(&serde_json::json!({}))
            .send()
            .await?;
        if !res.status().is_success() {
            // Server from before the second factor
            return if res.status() == StatusCode::NOT_FOUND {
                Ok(true)
            } else {
                Err(err(format!("Freigabe nicht feststellbar ({})", res.status())))
            };
        }
        Ok(res.text().await.unwrap_or_default().trim() == "true")
    }

    /// If the row is already there, only the answer to the first attempt got lost.
    async fn exists(&self, s: &Session, table: &str, id: &str) -> Result<bool, PowerSyncError> {
        let res = self
            .request(s, Method::GET, &format!("{table}?id=eq.{id}&select=id"))
            .send()
            .await?;
        if try_again(res.status()) {
            return Err(err(format!("Nachsehen fehlgeschlagen ({})", res.status())));
        }
        Ok(res.status().is_success() && res.text().await.unwrap_or_default().contains("\"id\""))
    }

    async fn upload_entry(&self, s: &Session, entry: &CrudEntry) -> Result<Outcome, PowerSyncError> {
        if !UPLOAD_TABLES.contains(&entry.table.as_str()) {
            log::warn!("Upload für unbekannte Tabelle {} verworfen", entry.table);
            return Ok(Outcome::Done);
        }

        let one = format!("{}?id=eq.{}", entry.table, entry.id);
        let req = match entry.update_type {
            UpdateType::Put => {
                let mut row = entry.data.clone().unwrap_or_default();
                row.insert("id".into(), Value::String(entry.id.clone()));
                self.request(s, Method::POST, &entry.table).json(&Value::Object(row))
            }
            UpdateType::Patch => self
                .request(s, Method::PATCH, &one)
                .json(&Value::Object(entry.data.clone().unwrap_or_default())),
            UpdateType::Delete => self.request(s, Method::DELETE, &one),
        };

        let res = req
            .header("Prefer", "return=minimal,resolution=merge-duplicates")
            .send()
            .await?;
        let status = res.status();
        if status.is_success() {
            return Ok(Outcome::Done);
        }

        let text = res.text().await.unwrap_or_default();
        if status == StatusCode::UNAUTHORIZED {
            let _ = self.app.emit("kauz://token-invalid", ());
        }
        if try_again(status) {
            return Err(err(format!("{status}: {text}")));
        }
        if status == StatusCode::FORBIDDEN && !self.session_approved(s).await? {
            let _ = self.app.emit("kauz://session-locked", ());
            return Err(err("Diese Anmeldung ist noch nicht freigegeben"));
        }
        if matches!(entry.update_type, UpdateType::Put)
            && matches!(status, StatusCode::FORBIDDEN | StatusCode::CONFLICT)
            && self.exists(s, &entry.table, &entry.id).await?
        {
            return Ok(Outcome::Done);
        }

        log::error!("Upload abgelehnt ({status}) {} {}: {text}", entry.table, entry.id);
        Ok(Outcome::Rejected { status: status.as_u16(), message: text })
    }

    /// Keeps a refused change in the local table `rejects`, because the next sync overwrites it with
    /// the state of the server. Text comes with all updates of the page, a single one can't be read
    /// without those before it.
    async fn keep_rejected(&self, entry: &CrudEntry, status: u16, message: &str) -> Result<(), PowerSyncError> {
        let data = entry.data.clone().map(|d| Value::Object(d).to_string());
        let mut page = match entry.table.as_str() {
            "pages" => Some(entry.id.clone()),
            _ => entry
                .data
                .as_ref()
                .and_then(|d| d.get("page_id"))
                .and_then(Value::as_str)
                .map(str::to_owned),
        };
        let failed = |e: String| err(format!("Abgelehnte Änderung nicht aufgehoben: {e}"));
        let writer = self.db.writer().await?;
        if page.is_none() && matches!(entry.table.as_str(), "tasks" | "comments" | "shares" | "page_members") {
            let sql = format!("SELECT page_id FROM {} WHERE id = ?1", entry.table);
            page = writer.query_row(&sql, (&entry.id,), |r| r.get(0)).unwrap_or(None);
        }
        writer
            .execute(
                "INSERT INTO rejects (id, tbl, row_id, op, data, page_id, title, kind, snapshot, status, message, at)
                 VALUES (lower(hex(randomblob(16))), ?1, ?2, ?3, ?4, ?5,
                   (SELECT title FROM pages WHERE id = ?5), (SELECT kind FROM pages WHERE id = ?5),
                   CASE WHEN ?1 = 'page_updates' AND NOT EXISTS (SELECT 1 FROM rejects WHERE page_id = ?5 AND snapshot IS NOT NULL)
                     THEN (SELECT json_group_array(data) FROM page_updates WHERE page_id = ?5) END,
                   ?6, ?7, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
                (
                    &entry.table,
                    &entry.id,
                    match entry.update_type {
                        UpdateType::Put => "PUT",
                        UpdateType::Patch => "PATCH",
                        UpdateType::Delete => "DELETE",
                    },
                    data,
                    page,
                    status,
                    message,
                ),
            )
            .map_err(|e| failed(e.to_string()))?;
        Ok(())
    }
}

#[async_trait]
impl<R: Runtime> MutationUploader for SupabaseUploader<R> {
    async fn upload(&self) -> Result<(), PowerSyncError> {
        let mut transactions = self.db.crud_transactions();
        while let Some(tx) = transactions.try_next().await? {
            let mut refused = false;
            for entry in &tx.crud {
                // compactPage replaces several rows with one: without the new one the old ones have to stay
                if refused && matches!(entry.update_type, UpdateType::Delete) {
                    continue;
                }
                // A long queue can outlive the token, so take the current one every time
                let session = current(&self.session)?;
                if let Outcome::Rejected { status, message } = self.upload_entry(&session, entry).await? {
                    refused = true;
                    // Only an extra since migration 012, nothing the user has to know about
                    if entry.table != "page_contributors" {
                        if let Err(e) = self.keep_rejected(entry, status, &message).await {
                            log::error!("{e}");
                        }
                        let _ = self.app.emit("kauz://upload-rejected", &entry.table);
                    }
                }
            }
            tx.complete().await?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_final_answers_refuse_a_change() {
        let later = |code: u16| try_again(StatusCode::from_u16(code).unwrap());
        for code in [401, 408, 425, 429, 500, 502, 503, 504] {
            assert!(later(code), "{code} may work later");
        }
        for code in [400, 403, 404, 409, 413, 422] {
            assert!(!later(code), "{code} is final");
        }
    }
}
