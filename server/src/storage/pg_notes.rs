//! PostgreSQL Note Groups & Notes storage (strictly scoped by `user_id`).

use sqlx::Row;
use uuid::Uuid;

use super::pg::PgStorage;
use crate::domain::now_rfc3339;
use crate::error::{AppError, AppResult};
use crate::models::{
    validate_note_group_name, validate_note_linked_date, NoteDto, NoteGroupDto, NoteInput,
};

impl PgStorage {
    async fn normalize_note_tag_id(&self, user_id: Uuid, raw_tag_id: &str) -> AppResult<String> {
        let trimmed = raw_tag_id.trim();
        if trimmed.is_empty() {
            return Ok(String::new());
        }
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM tv_tags WHERE user_id = $1 AND id = $2)",
        )
        .bind(user_id)
        .bind(trimmed)
        .fetch_one(&self.pool)
        .await?;
        Ok(if exists {
            trimmed.to_string()
        } else {
            String::new()
        })
    }

    async fn normalize_note_group_id(
        &self,
        user_id: Uuid,
        raw_group_id: &str,
    ) -> AppResult<String> {
        let trimmed = raw_group_id.trim();
        if trimmed.is_empty() {
            return Ok(String::new());
        }
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM tv_note_groups WHERE user_id = $1 AND id = $2)",
        )
        .bind(user_id)
        .bind(trimmed)
        .fetch_one(&self.pool)
        .await?;
        Ok(if exists {
            trimmed.to_string()
        } else {
            String::new()
        })
    }

    // ---- Note Groups ----

    pub async fn list_note_groups(&self, user_id: Uuid) -> AppResult<Vec<NoteGroupDto>> {
        let rows = sqlx::query(
            "SELECT id, name, sort_order, created_at, updated_at
             FROM tv_note_groups
             WHERE user_id = $1
             ORDER BY sort_order ASC, created_at ASC",
        )
        .bind(user_id)
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| NoteGroupDto {
                id: r.get(0),
                name: r.get(1),
                sort_order: r.get(2),
                created_at: r.get(3),
                updated_at: r.get(4),
            })
            .collect())
    }

    pub async fn get_note_group(&self, user_id: Uuid, group_id: &str) -> AppResult<NoteGroupDto> {
        let row = sqlx::query(
            "SELECT id, name, sort_order, created_at, updated_at
             FROM tv_note_groups
             WHERE user_id = $1 AND id = $2",
        )
        .bind(user_id)
        .bind(group_id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or_else(|| AppError::NotFound("找不到指定笔记分组".into()))?;
        Ok(NoteGroupDto {
            id: row.get(0),
            name: row.get(1),
            sort_order: row.get(2),
            created_at: row.get(3),
            updated_at: row.get(4),
        })
    }

    pub async fn create_note_group(
        &self,
        user_id: Uuid,
        raw_name: &str,
    ) -> AppResult<NoteGroupDto> {
        let name = validate_note_group_name(raw_name)?;
        let duplicate: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM tv_note_groups WHERE user_id = $1 AND LOWER(name) = LOWER($2))",
        )
        .bind(user_id)
        .bind(&name)
        .fetch_one(&self.pool)
        .await?;
        if duplicate {
            return Err(AppError::Domain("已存在同名分组".into()));
        }
        let next_order: i64 = sqlx::query_scalar(
            "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM tv_note_groups WHERE user_id = $1",
        )
        .bind(user_id)
        .fetch_one(&self.pool)
        .await?;
        let id = format!("ng-{}", Uuid::new_v4());
        let now = now_rfc3339();
        sqlx::query(
            "INSERT INTO tv_note_groups (user_id, id, name, sort_order, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6)",
        )
        .bind(user_id)
        .bind(&id)
        .bind(&name)
        .bind(next_order)
        .bind(&now)
        .bind(&now)
        .execute(&self.pool)
        .await?;
        self.get_note_group(user_id, &id).await
    }

    pub async fn update_note_group(
        &self,
        user_id: Uuid,
        group_id: &str,
        raw_name: &str,
    ) -> AppResult<NoteGroupDto> {
        let _existing = self.get_note_group(user_id, group_id).await?;
        let name = validate_note_group_name(raw_name)?;
        let duplicate: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM tv_note_groups WHERE user_id = $1 AND LOWER(name) = LOWER($2) AND id != $3)",
        )
        .bind(user_id)
        .bind(&name)
        .bind(group_id)
        .fetch_one(&self.pool)
        .await?;
        if duplicate {
            return Err(AppError::Domain("已存在同名分组".into()));
        }
        let now = now_rfc3339();
        sqlx::query(
            "UPDATE tv_note_groups SET name = $1, updated_at = $2 WHERE user_id = $3 AND id = $4",
        )
        .bind(&name)
        .bind(&now)
        .bind(user_id)
        .bind(group_id)
        .execute(&self.pool)
        .await?;
        self.get_note_group(user_id, group_id).await
    }

    pub async fn delete_note_group(&self, user_id: Uuid, group_id: &str) -> AppResult<()> {
        let mut tx = self.pool.begin().await?;
        let exists: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM tv_note_groups WHERE user_id = $1 AND id = $2)",
        )
        .bind(user_id)
        .bind(group_id)
        .fetch_one(&mut *tx)
        .await?;
        if !exists {
            return Err(AppError::NotFound("找不到指定笔记分组".into()));
        }
        sqlx::query("UPDATE tv_notes SET group_id = '' WHERE user_id = $1 AND group_id = $2")
            .bind(user_id)
            .bind(group_id)
            .execute(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM tv_note_groups WHERE user_id = $1 AND id = $2")
            .bind(user_id)
            .bind(group_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    pub async fn reorder_note_groups(
        &self,
        user_id: Uuid,
        group_ids: &[String],
    ) -> AppResult<Vec<NoteGroupDto>> {
        let mut tx = self.pool.begin().await?;
        let existing_ids: Vec<String> = sqlx::query_scalar(
            "SELECT id FROM tv_note_groups WHERE user_id = $1 ORDER BY sort_order ASC, created_at ASC",
        )
        .bind(user_id)
        .fetch_all(&mut *tx)
        .await?;

        let mut ordered = Vec::with_capacity(existing_ids.len());
        for id in group_ids {
            if existing_ids.contains(id) && !ordered.contains(id) {
                ordered.push(id.clone());
            }
        }
        for id in existing_ids {
            if !ordered.contains(&id) {
                ordered.push(id);
            }
        }

        let now = now_rfc3339();
        for (idx, id) in ordered.iter().enumerate() {
            sqlx::query(
                "UPDATE tv_note_groups SET sort_order = $1, updated_at = $2 WHERE user_id = $3 AND id = $4",
            )
            .bind(idx as i64)
            .bind(&now)
            .bind(user_id)
            .bind(id)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        self.list_note_groups(user_id).await
    }

    // ---- Notes ----

    pub async fn list_notes(&self, user_id: Uuid, deleted_only: bool) -> AppResult<Vec<NoteDto>> {
        let sql = if deleted_only {
            "SELECT id, title, content, tag_id, group_id, pinned, linked_date, deleted_at, created_at, updated_at
             FROM tv_notes WHERE user_id = $1 AND deleted_at IS NOT NULL ORDER BY deleted_at DESC"
        } else {
            "SELECT id, title, content, tag_id, group_id, pinned, linked_date, deleted_at, created_at, updated_at
             FROM tv_notes WHERE user_id = $1 AND deleted_at IS NULL ORDER BY pinned DESC, updated_at DESC, created_at DESC"
        };
        let rows = sqlx::query(sql).bind(user_id).fetch_all(&self.pool).await?;
        Ok(rows
            .into_iter()
            .map(|r| NoteDto {
                id: r.get(0),
                title: r.get(1),
                content: r.get(2),
                tag_id: r.get(3),
                group_id: r.get(4),
                pinned: r.get(5),
                linked_date: r.get(6),
                deleted_at: r.get(7),
                created_at: r.get(8),
                updated_at: r.get(9),
            })
            .collect())
    }

    pub async fn get_note(&self, user_id: Uuid, note_id: &str) -> AppResult<NoteDto> {
        let row = sqlx::query(
            "SELECT id, title, content, tag_id, group_id, pinned, linked_date, deleted_at, created_at, updated_at
             FROM tv_notes WHERE user_id = $1 AND id = $2",
        )
        .bind(user_id)
        .bind(note_id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or_else(|| AppError::NotFound("找不到指定便签".into()))?;
        Ok(NoteDto {
            id: row.get(0),
            title: row.get(1),
            content: row.get(2),
            tag_id: row.get(3),
            group_id: row.get(4),
            pinned: row.get(5),
            linked_date: row.get(6),
            deleted_at: row.get(7),
            created_at: row.get(8),
            updated_at: row.get(9),
        })
    }

    pub async fn create_note(&self, user_id: Uuid, input: NoteInput) -> AppResult<NoteDto> {
        let id = format!("n-{}", Uuid::new_v4());
        let title = input.title.trim().to_string();
        let tag_id = self.normalize_note_tag_id(user_id, &input.tag_id).await?;
        let group_id = self
            .normalize_note_group_id(user_id, &input.group_id)
            .await?;
        let linked_date = validate_note_linked_date(&input.linked_date)?;
        let now = now_rfc3339();
        sqlx::query(
            "INSERT INTO tv_notes (user_id, id, title, content, tag_id, group_id, pinned, linked_date, deleted_at, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL, $9, $10)",
        )
        .bind(user_id)
        .bind(&id)
        .bind(&title)
        .bind(&input.content)
        .bind(&tag_id)
        .bind(&group_id)
        .bind(input.pinned)
        .bind(&linked_date)
        .bind(&now)
        .bind(&now)
        .execute(&self.pool)
        .await?;
        self.get_note(user_id, &id).await
    }

    pub async fn update_note(
        &self,
        user_id: Uuid,
        note_id: &str,
        input: NoteInput,
    ) -> AppResult<NoteDto> {
        let existing = self.get_note(user_id, note_id).await?;
        if existing.deleted_at.is_some() {
            return Err(AppError::Domain(
                "回收站中的便签无法直接编辑，请先恢复".into(),
            ));
        }
        let title = input.title.trim().to_string();
        let tag_id = self.normalize_note_tag_id(user_id, &input.tag_id).await?;
        let group_id = self
            .normalize_note_group_id(user_id, &input.group_id)
            .await?;
        let linked_date = validate_note_linked_date(&input.linked_date)?;
        let now = now_rfc3339();
        sqlx::query(
            "UPDATE tv_notes
             SET title = $1, content = $2, tag_id = $3, group_id = $4, pinned = $5, linked_date = $6, updated_at = $7
             WHERE user_id = $8 AND id = $9 AND deleted_at IS NULL",
        )
        .bind(&title)
        .bind(&input.content)
        .bind(&tag_id)
        .bind(&group_id)
        .bind(input.pinned)
        .bind(&linked_date)
        .bind(&now)
        .bind(user_id)
        .bind(note_id)
        .execute(&self.pool)
        .await?;
        self.get_note(user_id, note_id).await
    }

    pub async fn append_note(
        &self,
        user_id: Uuid,
        note_id: &str,
        content: &str,
    ) -> AppResult<NoteDto> {
        if content.trim().is_empty() {
            return Err(AppError::Domain("请输入要追加的内容".into()));
        }
        let now = now_rfc3339();
        let res = sqlx::query(
            "UPDATE tv_notes
             SET content = CASE WHEN content = '' THEN $1 ELSE content || E'\\n\\n' || $1 END,
                 updated_at = $2
             WHERE user_id = $3 AND id = $4 AND deleted_at IS NULL",
        )
        .bind(content)
        .bind(&now)
        .bind(user_id)
        .bind(note_id)
        .execute(&self.pool)
        .await?;
        if res.rows_affected() == 0 {
            return Err(AppError::NotFound("找不到可追加的便签".into()));
        }
        self.get_note(user_id, note_id).await
    }

    pub async fn move_note_to_group(
        &self,
        user_id: Uuid,
        note_id: &str,
        raw_group_id: &str,
    ) -> AppResult<NoteDto> {
        let existing = self.get_note(user_id, note_id).await?;
        if existing.deleted_at.is_some() {
            return Err(AppError::Domain(
                "回收站中的便签无法移动分组，请先恢复".into(),
            ));
        }
        let trimmed = raw_group_id.trim();
        let group_id = if trimmed.is_empty() {
            String::new()
        } else {
            let exists: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT 1 FROM tv_note_groups WHERE user_id = $1 AND id = $2)",
            )
            .bind(user_id)
            .bind(trimmed)
            .fetch_one(&self.pool)
            .await?;
            if !exists {
                return Err(AppError::NotFound("找不到指定笔记分组".into()));
            }
            trimmed.to_string()
        };
        if existing.group_id == group_id {
            return Ok(existing);
        }
        let now = now_rfc3339();
        sqlx::query(
            "UPDATE tv_notes SET group_id = $1, updated_at = $2 WHERE user_id = $3 AND id = $4 AND deleted_at IS NULL",
        )
        .bind(&group_id)
        .bind(&now)
        .bind(user_id)
        .bind(note_id)
        .execute(&self.pool)
        .await?;
        self.get_note(user_id, note_id).await
    }

    pub async fn soft_delete_note(&self, user_id: Uuid, note_id: &str) -> AppResult<NoteDto> {
        let now = now_rfc3339();
        let res = sqlx::query(
            "UPDATE tv_notes SET deleted_at = $1, updated_at = $1
             WHERE user_id = $2 AND id = $3 AND deleted_at IS NULL",
        )
        .bind(&now)
        .bind(user_id)
        .bind(note_id)
        .execute(&self.pool)
        .await?;
        if res.rows_affected() == 0 {
            return Err(AppError::NotFound("找不到指定便签".into()));
        }
        self.get_note(user_id, note_id).await
    }

    pub async fn restore_note(&self, user_id: Uuid, note_id: &str) -> AppResult<NoteDto> {
        let now = now_rfc3339();
        let res = sqlx::query(
            "UPDATE tv_notes SET deleted_at = NULL, updated_at = $1
             WHERE user_id = $2 AND id = $3 AND deleted_at IS NOT NULL",
        )
        .bind(&now)
        .bind(user_id)
        .bind(note_id)
        .execute(&self.pool)
        .await?;
        if res.rows_affected() == 0 {
            return Err(AppError::NotFound("回收站中找不到该便签".into()));
        }
        self.get_note(user_id, note_id).await
    }

    pub async fn purge_note(&self, user_id: Uuid, note_id: &str) -> AppResult<()> {
        let res = sqlx::query(
            "DELETE FROM tv_notes WHERE user_id = $1 AND id = $2 AND deleted_at IS NOT NULL",
        )
        .bind(user_id)
        .bind(note_id)
        .execute(&self.pool)
        .await?;
        if res.rows_affected() == 0 {
            return Err(AppError::NotFound("回收站中找不到该便签".into()));
        }
        Ok(())
    }
}
