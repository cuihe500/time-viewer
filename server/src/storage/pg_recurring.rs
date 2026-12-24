//! PostgreSQL recurring rules, snapshot occurrences, reschedule freeze, and postpone/undo transactions.

use std::collections::HashSet;

use chrono::{Datelike, Duration};
use sqlx::Row;
use uuid::Uuid;

use super::pg::PgStorage;
use crate::domain::{clamp_duration, clamp_start_min, now_rfc3339, validate_date};
use crate::error::{AppError, AppResult};
use crate::models::{
    normalize_recurring_input, rule_occurs_on, PostponeRecurringOccurrenceInput,
    PostponeRecurringResultDto, RecurringOccurrenceDto, RecurringOccurrenceRecord,
    RecurringOccurrenceStateInput, RecurringRuleDto, RecurringRuleInput,
    RecurringSubtaskTemplateDto, RescheduleRecurringOccurrenceInput, RescheduleRecurringResultDto,
    SubtaskInput, TaskInput, UndoPostponeRecurringOccurrenceInput,
};

impl PgStorage {
    async fn list_recurring_rules_by_archived(
        &self,
        user_id: Uuid,
        archived: bool,
    ) -> AppResult<Vec<RecurringRuleDto>> {
        let sql = if archived {
            "SELECT id, title, note, tag_id, priority, frequency, interval_count, weekdays_json, month_day, mode, start_min, duration, starts_on, ends_on, active, subtasks_json, created_at, updated_at
             FROM tv_recurring_rules WHERE user_id = $1 AND archived = TRUE ORDER BY updated_at DESC"
        } else {
            "SELECT id, title, note, tag_id, priority, frequency, interval_count, weekdays_json, month_day, mode, start_min, duration, starts_on, ends_on, active, subtasks_json, created_at, updated_at
             FROM tv_recurring_rules WHERE user_id = $1 AND archived = FALSE ORDER BY created_at DESC"
        };
        let rows = sqlx::query(sql).bind(user_id).fetch_all(&self.pool).await?;
        Ok(rows
            .into_iter()
            .map(|r| {
                let interval = r.get::<i64, _>(6).clamp(1, 99) as u32;
                let weekdays_json: String = r.get(7);
                let weekdays: Vec<u32> = serde_json::from_str(&weekdays_json).unwrap_or_default();
                let subtasks_json: String = r.get(15);
                let subtasks: Vec<RecurringSubtaskTemplateDto> =
                    serde_json::from_str(&subtasks_json).unwrap_or_default();
                RecurringRuleDto {
                    id: r.get(0),
                    title: r.get(1),
                    note: r.get(2),
                    tag_id: r.get(3),
                    priority: r.get(4),
                    frequency: r.get(5),
                    interval,
                    weekdays,
                    month_day: r.get::<Option<i64>, _>(8).map(|v| v as u32),
                    mode: r.get(9),
                    start_min: r.get(10),
                    duration: r.get(11),
                    starts_on: r.get(12),
                    ends_on: r.get(13),
                    active: r.get(14),
                    subtasks,
                    created_at: r.get(16),
                    updated_at: r.get(17),
                }
            })
            .collect())
    }

    pub async fn list_recurring_rules(&self, user_id: Uuid) -> AppResult<Vec<RecurringRuleDto>> {
        self.list_recurring_rules_by_archived(user_id, false).await
    }

    pub async fn list_archived_recurring_rules(
        &self,
        user_id: Uuid,
    ) -> AppResult<Vec<RecurringRuleDto>> {
        self.list_recurring_rules_by_archived(user_id, true).await
    }

    pub async fn create_recurring_rule(
        &self,
        user_id: Uuid,
        input: RecurringRuleInput,
    ) -> AppResult<RecurringRuleDto> {
        let norm = normalize_recurring_input(input)?;
        let id = format!("r-{}", Uuid::new_v4());
        let now = now_rfc3339();
        let weekdays_json = serde_json::to_string(&norm.weekdays)?;
        let subtasks_json = serde_json::to_string(&norm.subtasks)?;
        sqlx::query(
            "INSERT INTO tv_recurring_rules (user_id, id, title, note, tag_id, priority, frequency, interval_count, weekdays_json, month_day, mode, start_min, duration, starts_on, ends_on, active, subtasks_json, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)",
        )
        .bind(user_id)
        .bind(&id)
        .bind(&norm.title)
        .bind(&norm.note)
        .bind(&norm.tag_id)
        .bind(norm.priority.as_str())
        .bind(norm.frequency.as_str())
        .bind(i64::from(norm.interval))
        .bind(&weekdays_json)
        .bind(norm.month_day.map(i64::from))
        .bind(norm.mode.as_str())
        .bind(norm.start_min)
        .bind(norm.duration)
        .bind(&norm.starts_on)
        .bind(&norm.ends_on)
        .bind(norm.active)
        .bind(&subtasks_json)
        .bind(&now)
        .bind(&now)
        .execute(&self.pool)
        .await?;
        Ok(RecurringRuleDto {
            id,
            title: norm.title,
            note: norm.note,
            tag_id: norm.tag_id,
            priority: norm.priority.as_str().to_string(),
            frequency: norm.frequency.as_str().to_string(),
            interval: norm.interval,
            weekdays: norm.weekdays,
            month_day: norm.month_day,
            mode: norm.mode.as_str().to_string(),
            start_min: norm.start_min,
            duration: norm.duration,
            starts_on: norm.starts_on,
            ends_on: norm.ends_on,
            active: norm.active,
            subtasks: norm.subtasks,
            created_at: now.clone(),
            updated_at: now,
        })
    }

    pub async fn update_recurring_rule(
        &self,
        user_id: Uuid,
        rule_id: &str,
        input: RecurringRuleInput,
    ) -> AppResult<RecurringRuleDto> {
        let norm = normalize_recurring_input(input)?;
        let now = now_rfc3339();
        let weekdays_json = serde_json::to_string(&norm.weekdays)?;
        let subtasks_json = serde_json::to_string(&norm.subtasks)?;
        let res = sqlx::query(
            "UPDATE tv_recurring_rules
             SET title = $3, note = $4, tag_id = $5, priority = $6, frequency = $7,
                 interval_count = $8, weekdays_json = $9, month_day = $10, mode = $11,
                 start_min = $12, duration = $13, starts_on = $14, ends_on = $15,
                 active = $16, subtasks_json = $17, updated_at = $18
             WHERE user_id = $1 AND id = $2 AND archived = FALSE",
        )
        .bind(user_id)
        .bind(rule_id)
        .bind(&norm.title)
        .bind(&norm.note)
        .bind(&norm.tag_id)
        .bind(norm.priority.as_str())
        .bind(norm.frequency.as_str())
        .bind(i64::from(norm.interval))
        .bind(&weekdays_json)
        .bind(norm.month_day.map(i64::from))
        .bind(norm.mode.as_str())
        .bind(norm.start_min)
        .bind(norm.duration)
        .bind(&norm.starts_on)
        .bind(&norm.ends_on)
        .bind(norm.active)
        .bind(&subtasks_json)
        .bind(&now)
        .execute(&self.pool)
        .await?;
        if res.rows_affected() == 0 {
            return Err(AppError::NotFound("找不到指定重复规则".into()));
        }
        self.list_recurring_rules(user_id)
            .await?
            .into_iter()
            .find(|r| r.id == rule_id)
            .ok_or_else(|| AppError::NotFound("找不到指定重复规则".into()))
    }

    async fn delete_uncompleted_occurrences(&self, user_id: Uuid, rule_id: &str) -> AppResult<()> {
        let rows = sqlx::query(
            "SELECT id, record_json FROM tv_recurring_occurrences WHERE user_id = $1 AND rule_id = $2",
        )
        .bind(user_id)
        .bind(rule_id)
        .fetch_all(&self.pool)
        .await?;
        for r in rows {
            let id: String = r.get(0);
            let json: String = r.get(1);
            if let Ok(record) = serde_json::from_str::<RecurringOccurrenceRecord>(&json) {
                if !record.occurrence.done && !record.occurrence.skipped {
                    sqlx::query(
                        "DELETE FROM tv_recurring_occurrences WHERE user_id = $1 AND id = $2",
                    )
                    .bind(user_id)
                    .bind(id)
                    .execute(&self.pool)
                    .await?;
                }
            }
        }
        Ok(())
    }

    pub async fn toggle_recurring_rule(
        &self,
        user_id: Uuid,
        rule_id: &str,
        active: bool,
    ) -> AppResult<RecurringRuleDto> {
        let res = sqlx::query(
            "UPDATE tv_recurring_rules SET active = $3, updated_at = $4
             WHERE user_id = $1 AND id = $2 AND archived = FALSE",
        )
        .bind(user_id)
        .bind(rule_id)
        .bind(active)
        .bind(now_rfc3339())
        .execute(&self.pool)
        .await?;
        if res.rows_affected() == 0 {
            return Err(AppError::NotFound("找不到指定重复规则".into()));
        }
        if !active {
            self.delete_uncompleted_occurrences(user_id, rule_id).await?;
        }
        self.list_recurring_rules(user_id)
            .await?
            .into_iter()
            .find(|r| r.id == rule_id)
            .ok_or_else(|| AppError::NotFound("找不到指定重复规则".into()))
    }

    pub async fn archive_recurring_rule(
        &self,
        user_id: Uuid,
        rule_id: &str,
    ) -> AppResult<RecurringRuleDto> {
        let res = sqlx::query(
            "UPDATE tv_recurring_rules SET archived = TRUE, active = FALSE, updated_at = $3
             WHERE user_id = $1 AND id = $2 AND archived = FALSE",
        )
        .bind(user_id)
        .bind(rule_id)
        .bind(now_rfc3339())
        .execute(&self.pool)
        .await?;
        if res.rows_affected() == 0 {
            return Err(AppError::NotFound("找不到指定重复规则".into()));
        }
        self.delete_uncompleted_occurrences(user_id, rule_id).await?;
        self.list_archived_recurring_rules(user_id)
            .await?
            .into_iter()
            .find(|r| r.id == rule_id)
            .ok_or_else(|| AppError::NotFound("找不到指定重复规则".into()))
    }

    pub async fn restore_recurring_rule(
        &self,
        user_id: Uuid,
        rule_id: &str,
    ) -> AppResult<RecurringRuleDto> {
        let res = sqlx::query(
            "UPDATE tv_recurring_rules SET archived = FALSE, active = TRUE, updated_at = $3
             WHERE user_id = $1 AND id = $2 AND archived = TRUE",
        )
        .bind(user_id)
        .bind(rule_id)
        .bind(now_rfc3339())
        .execute(&self.pool)
        .await?;
        if res.rows_affected() == 0 {
            return Err(AppError::NotFound("找不到指定已归档规则".into()));
        }
        self.list_recurring_rules(user_id)
            .await?
            .into_iter()
            .find(|r| r.id == rule_id)
            .ok_or_else(|| AppError::NotFound("找不到指定重复规则".into()))
    }

    pub async fn list_recurring_occurrences_range(
        &self,
        user_id: Uuid,
        from_date: &str,
        to_date: &str,
    ) -> AppResult<Vec<RecurringOccurrenceDto>> {
        let start = validate_date(from_date, "起始日期")?;
        let end = validate_date(to_date, "结束日期")?;
        if end < start || (end - start).num_days() > 400 {
            return Err(AppError::Schema("查询日期跨度无效（最多 400 天）".into()));
        }
        let holidays = self.get_holiday_calendar().await;
        let rules = self.list_recurring_rules(user_id).await?;
        let active_rule_ids: HashSet<&str> = rules
            .iter()
            .filter(|r| r.active)
            .map(|r| r.id.as_str())
            .collect();
        let rows = sqlx::query_scalar::<_, String>(
            "SELECT record_json FROM tv_recurring_occurrences
             WHERE user_id = $1 AND occurrence_date BETWEEN $2 AND $3
             ORDER BY occurrence_date, id",
        )
        .bind(user_id)
        .bind(from_date)
        .bind(to_date)
        .fetch_all(&self.pool)
        .await?;

        let mut recorded_ids = HashSet::new();
        let mut results = Vec::new();
        for json in rows {
            let record: RecurringOccurrenceRecord = serde_json::from_str(&json)?;
            let occurrence = record.resolve();
            recorded_ids.insert(format!("ro:{}:{}", occurrence.rule_id, occurrence.occurrence_date));
            if !occurrence.skipped
                && (occurrence.done || active_rule_ids.contains(occurrence.rule_id.as_str()))
            {
                results.push(occurrence);
            }
        }
        let mut cur = start;
        while cur <= end {
            let cur_str = cur.format("%Y-%m-%d").to_string();
            for rule in &rules {
                if rule_occurs_on(rule, cur, &holidays) {
                    let occurrence = RecurringOccurrenceDto::from_rule(rule, &cur_str);
                    if !recorded_ids.contains(&occurrence.id) {
                        results.push(occurrence);
                    }
                }
            }
            cur += Duration::days(1);
        }
        results.sort_by(|a, b| a.occurrence_date.cmp(&b.occurrence_date));
        Ok(results)
    }

    pub async fn set_recurring_occurrence_state(
        &self,
        user_id: Uuid,
        input: RecurringOccurrenceStateInput,
    ) -> AppResult<RecurringOccurrenceDto> {
        let date = validate_date(&input.occurrence_date, "发生日期")?;
        let holidays = self.get_holiday_calendar().await;
        let existing = sqlx::query_scalar::<_, String>(
            "SELECT record_json FROM tv_recurring_occurrences
             WHERE user_id = $1 AND rule_id = $2 AND occurrence_date = $3",
        )
        .bind(user_id)
        .bind(&input.rule_id)
        .bind(&input.occurrence_date)
        .fetch_optional(&self.pool)
        .await?;

        let rules = self.list_recurring_rules(user_id).await?;
        let mut record = if let Some(json) = existing {
            serde_json::from_str::<RecurringOccurrenceRecord>(&json)?
        } else {
            let rule = rules
                .iter()
                .find(|r| r.id == input.rule_id && rule_occurs_on(r, date, &holidays))
                .ok_or_else(|| AppError::NotFound("指定日期没有可记录的重复事项".into()))?;
            RecurringOccurrenceRecord {
                occurrence: RecurringOccurrenceDto::from_rule(rule, &input.occurrence_date),
                override_start_min: None,
                override_duration: None,
            }
        };
        let prev_done = record.occurrence.done;
        if let Some(done) = input.done {
            record.occurrence.done = done;
            if done != prev_done {
                if done {
                    let now = now_rfc3339();
                    for sub in &mut record.occurrence.subtasks {
                        if !sub.done {
                            sub.done = true;
                            sub.completed_at = Some(now.clone());
                            sub.auto_completed_by_parent = true;
                        }
                    }
                } else {
                    for sub in &mut record.occurrence.subtasks {
                        if sub.auto_completed_by_parent {
                            sub.done = false;
                            sub.completed_at = None;
                            sub.auto_completed_by_parent = false;
                        }
                    }
                }
            }
        }
        if let Some(skipped) = input.skipped {
            record.occurrence.skipped = skipped;
        }
        if let Some(start) = input.override_start_min {
            record.override_start_min = start.map(clamp_start_min);
        }
        if let Some(duration) = input.override_duration {
            record.override_duration = duration.map(clamp_duration);
        }

        let has_overrides =
            record.override_start_min.is_some() || record.override_duration.is_some();
        let has_subtask_progress = record.occurrence.subtasks.iter().any(|s| s.done);
        let rule_is_active = rules.iter().any(|r| r.id == input.rule_id && r.active);
        if !record.occurrence.done
            && !record.occurrence.skipped
            && (!has_overrides || !rule_is_active)
            && (!has_subtask_progress || !rule_is_active)
        {
            sqlx::query(
                "DELETE FROM tv_recurring_occurrences
                 WHERE user_id = $1 AND rule_id = $2 AND occurrence_date = $3",
            )
            .bind(user_id)
            .bind(&input.rule_id)
            .bind(&input.occurrence_date)
            .execute(&self.pool)
            .await?;
            return Ok(record.resolve());
        }

        sqlx::query(
            "INSERT INTO tv_recurring_occurrences (user_id, id, rule_id, occurrence_date, record_json)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (user_id, rule_id, occurrence_date)
             DO UPDATE SET record_json = EXCLUDED.record_json",
        )
        .bind(user_id)
        .bind(&record.occurrence.id)
        .bind(&input.rule_id)
        .bind(&input.occurrence_date)
        .bind(serde_json::to_string(&record)?)
        .execute(&self.pool)
        .await?;
        Ok(record.resolve())
    }

    pub async fn set_recurring_occurrence_subtask_done(
        &self,
        user_id: Uuid,
        rule_id: &str,
        occurrence_date: &str,
        subtask_id: &str,
        done: bool,
    ) -> AppResult<RecurringOccurrenceDto> {
        let date = validate_date(occurrence_date, "发生日期")?;
        let holidays = self.get_holiday_calendar().await;
        let existing = sqlx::query_scalar::<_, String>(
            "SELECT record_json FROM tv_recurring_occurrences
             WHERE user_id = $1 AND rule_id = $2 AND occurrence_date = $3",
        )
        .bind(user_id)
        .bind(rule_id)
        .bind(occurrence_date)
        .fetch_optional(&self.pool)
        .await?;

        let rules = self.list_recurring_rules(user_id).await?;
        let mut record = if let Some(json) = existing {
            serde_json::from_str::<RecurringOccurrenceRecord>(&json)?
        } else {
            let rule = rules
                .iter()
                .find(|r| r.id == rule_id && rule_occurs_on(r, date, &holidays))
                .ok_or_else(|| AppError::NotFound("指定日期没有可记录的重复事项".into()))?;
            RecurringOccurrenceRecord {
                occurrence: RecurringOccurrenceDto::from_rule(rule, occurrence_date),
                override_start_min: None,
                override_duration: None,
            }
        };
        let Some(sub) = record
            .occurrence
            .subtasks
            .iter_mut()
            .find(|s| s.id == subtask_id)
        else {
            return Err(AppError::NotFound("该重复事项中找不到指定子任务".into()));
        };
        if sub.done == done {
            return Ok(record.resolve());
        }
        sub.done = done;
        sub.completed_at = done.then(now_rfc3339);
        sub.auto_completed_by_parent = false;

        let has_overrides =
            record.override_start_min.is_some() || record.override_duration.is_some();
        let has_subtask_progress = record.occurrence.subtasks.iter().any(|s| s.done);
        let rule_is_active = rules.iter().any(|r| r.id == rule_id && r.active);
        if !record.occurrence.done
            && !record.occurrence.skipped
            && (!has_overrides || !rule_is_active)
            && (!has_subtask_progress || !rule_is_active)
        {
            sqlx::query(
                "DELETE FROM tv_recurring_occurrences
                 WHERE user_id = $1 AND rule_id = $2 AND occurrence_date = $3",
            )
            .bind(user_id)
            .bind(rule_id)
            .bind(occurrence_date)
            .execute(&self.pool)
            .await?;
            return Ok(record.resolve());
        }

        sqlx::query(
            "INSERT INTO tv_recurring_occurrences (user_id, id, rule_id, occurrence_date, record_json)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (user_id, rule_id, occurrence_date)
             DO UPDATE SET record_json = EXCLUDED.record_json",
        )
        .bind(user_id)
        .bind(&record.occurrence.id)
        .bind(rule_id)
        .bind(occurrence_date)
        .bind(serde_json::to_string(&record)?)
        .execute(&self.pool)
        .await?;
        Ok(record.resolve())
    }

    pub async fn reschedule_recurring_occurrence(
        &self,
        user_id: Uuid,
        input: RescheduleRecurringOccurrenceInput,
    ) -> AppResult<RescheduleRecurringResultDto> {
        let target_date = validate_date(&input.occurrence_date, "发生日期")?;
        let next_start_min = clamp_start_min(input.start_min);
        let next_duration = clamp_duration(input.duration);
        match input.scope.as_str() {
            "single" => {
                let occurrence = self
                    .set_recurring_occurrence_state(
                        user_id,
                        RecurringOccurrenceStateInput {
                            rule_id: input.rule_id,
                            occurrence_date: input.occurrence_date,
                            done: None,
                            skipped: None,
                            override_start_min: Some(Some(next_start_min)),
                            override_duration: Some(Some(next_duration)),
                        },
                    )
                    .await?;
                let recurring_rules = self.list_recurring_rules(user_id).await?;
                Ok(RescheduleRecurringResultDto {
                    scope: "single".into(),
                    recurring_rules,
                    occurrence,
                })
            }
            "this_and_future" => {
                let holidays = self.get_holiday_calendar().await;
                let rule = self
                    .list_recurring_rules(user_id)
                    .await?
                    .into_iter()
                    .find(|r| r.id == input.rule_id)
                    .ok_or_else(|| {
                        AppError::NotFound("原重复规则已归档或不存在，仅支持调整本次安排".into())
                    })?;
                let rule_starts = validate_date(&rule.starts_on, "重复开始日期")?;
                let now = now_rfc3339();
                let time_changed = rule.mode != "timeline"
                    || rule.start_min != Some(next_start_min)
                    || rule.duration != next_duration;
                let mut past_dates_to_snapshot = Vec::new();
                if time_changed && target_date > rule_starts {
                    let window_start = rule_starts.max(target_date - Duration::days(366));
                    let mut cur = window_start;
                    while cur < target_date {
                        if rule_occurs_on(&rule, cur, &holidays) {
                            past_dates_to_snapshot.push(cur.format("%Y-%m-%d").to_string());
                        }
                        cur += Duration::days(1);
                    }
                }

                let mut tx = self.pool.begin().await?;
                if !past_dates_to_snapshot.is_empty() {
                    let existing_past: HashSet<String> = sqlx::query_scalar::<_, String>(
                        "SELECT occurrence_date FROM tv_recurring_occurrences
                         WHERE user_id = $1 AND rule_id = $2 AND occurrence_date < $3",
                    )
                    .bind(user_id)
                    .bind(&rule.id)
                    .bind(&input.occurrence_date)
                    .fetch_all(&mut *tx)
                    .await?
                    .into_iter()
                    .collect();

                    for past_date in past_dates_to_snapshot {
                        if existing_past.contains(&past_date) {
                            continue;
                        }
                        let occ = RecurringOccurrenceDto::from_rule(&rule, &past_date);
                        let record = RecurringOccurrenceRecord {
                            override_start_min: rule.start_min,
                            override_duration: Some(rule.duration),
                            occurrence: occ,
                        };
                        sqlx::query(
                            "INSERT INTO tv_recurring_occurrences (user_id, id, rule_id, occurrence_date, record_json)
                             VALUES ($1, $2, $3, $4, $5)",
                        )
                        .bind(user_id)
                        .bind(&record.occurrence.id)
                        .bind(&rule.id)
                        .bind(&past_date)
                        .bind(serde_json::to_string(&record)?)
                        .execute(&mut *tx)
                        .await?;
                    }
                }

                sqlx::query(
                    "UPDATE tv_recurring_rules
                     SET mode = 'timeline', start_min = $3, duration = $4, updated_at = $5
                     WHERE user_id = $1 AND id = $2 AND archived = FALSE",
                )
                .bind(user_id)
                .bind(&rule.id)
                .bind(next_start_min)
                .bind(next_duration)
                .bind(&now)
                .execute(&mut *tx)
                .await?;

                let future_rows = sqlx::query(
                    "SELECT id, occurrence_date, record_json
                     FROM tv_recurring_occurrences
                     WHERE user_id = $1 AND rule_id = $2 AND occurrence_date >= $3",
                )
                .bind(user_id)
                .bind(&rule.id)
                .bind(&input.occurrence_date)
                .fetch_all(&mut *tx)
                .await?;

                for row in future_rows {
                    let row_id: String = row.get(0);
                    let occ_date: String = row.get(1);
                    let json: String = row.get(2);
                    let Ok(mut record) = serde_json::from_str::<RecurringOccurrenceRecord>(&json)
                    else {
                        continue;
                    };
                    let has_subtask_progress = record.occurrence.subtasks.iter().any(|s| s.done);
                    if !record.occurrence.done
                        && !record.occurrence.skipped
                        && !has_subtask_progress
                    {
                        sqlx::query(
                            "DELETE FROM tv_recurring_occurrences WHERE user_id = $1 AND id = $2",
                        )
                        .bind(user_id)
                        .bind(&row_id)
                        .execute(&mut *tx)
                        .await?;
                    } else if record.occurrence.done
                        || (!record.occurrence.skipped && has_subtask_progress)
                    {
                        record.override_start_min = None;
                        record.override_duration = None;
                        if occ_date == input.occurrence_date || !record.occurrence.done {
                            record.occurrence.mode = "timeline".into();
                            record.occurrence.start_min = Some(next_start_min);
                            record.occurrence.duration = next_duration;
                        }
                        sqlx::query(
                            "UPDATE tv_recurring_occurrences SET record_json = $3
                             WHERE user_id = $1 AND id = $2",
                        )
                        .bind(user_id)
                        .bind(&row_id)
                        .bind(serde_json::to_string(&record)?)
                        .execute(&mut *tx)
                        .await?;
                    }
                }
                tx.commit().await?;

                let mut updated_rule = rule;
                updated_rule.mode = "timeline".into();
                updated_rule.start_min = Some(next_start_min);
                updated_rule.duration = next_duration;
                updated_rule.updated_at = now;

                let saved_occ = sqlx::query_scalar::<_, String>(
                    "SELECT record_json FROM tv_recurring_occurrences
                     WHERE user_id = $1 AND rule_id = $2 AND occurrence_date = $3",
                )
                .bind(user_id)
                .bind(&updated_rule.id)
                .bind(&input.occurrence_date)
                .fetch_optional(&self.pool)
                .await?;
                let occurrence = if let Some(json) = saved_occ {
                    serde_json::from_str::<RecurringOccurrenceRecord>(&json)?.resolve()
                } else {
                    RecurringOccurrenceDto::from_rule(&updated_rule, &input.occurrence_date)
                };
                let recurring_rules = self.list_recurring_rules(user_id).await?;
                Ok(RescheduleRecurringResultDto {
                    scope: "this_and_future".into(),
                    recurring_rules,
                    occurrence,
                })
            }
            _ => Err(AppError::Schema(
                "调整范围仅支持 single 或 this_and_future".into(),
            )),
        }
    }

    pub async fn postpone_recurring_occurrence(
        &self,
        user_id: Uuid,
        input: PostponeRecurringOccurrenceInput,
    ) -> AppResult<PostponeRecurringResultDto> {
        let source_date = validate_date(&input.occurrence_date, "发生日期")?;
        let target_date_naive = source_date
            .succ_opt()
            .ok_or_else(|| AppError::Schema("目标日期溢出".into()))?;
        let target_date = target_date_naive.format("%Y-%m-%d").to_string();
        let holidays = self.get_holiday_calendar().await;

        let rule = self
            .list_recurring_rules(user_id)
            .await?
            .into_iter()
            .find(|r| r.id == input.rule_id && r.active)
            .ok_or_else(|| AppError::NotFound("原重复规则已暂停或归档，无法推迟".into()))?;

        let existing = sqlx::query_scalar::<_, String>(
            "SELECT record_json FROM tv_recurring_occurrences
             WHERE user_id = $1 AND rule_id = $2 AND occurrence_date = $3",
        )
        .bind(user_id)
        .bind(&input.rule_id)
        .bind(&input.occurrence_date)
        .fetch_optional(&self.pool)
        .await?;

        let mut record = if let Some(json) = existing {
            serde_json::from_str::<RecurringOccurrenceRecord>(&json)?
        } else {
            if !rule_occurs_on(&rule, source_date, &holidays) {
                return Err(AppError::NotFound("指定日期没有可推迟的重复事项".into()));
            }
            RecurringOccurrenceRecord {
                occurrence: RecurringOccurrenceDto::from_rule(&rule, &input.occurrence_date),
                override_start_min: None,
                override_duration: None,
            }
        };
        if record.occurrence.done {
            return Err(AppError::Domain("已完成的重复事项无需推迟".into()));
        }
        if record.occurrence.skipped {
            return Err(AppError::Domain("该重复事项已从当日移除".into()));
        }

        let target_existing = sqlx::query_scalar::<_, String>(
            "SELECT record_json FROM tv_recurring_occurrences
             WHERE user_id = $1 AND rule_id = $2 AND occurrence_date = $3",
        )
        .bind(user_id)
        .bind(&input.rule_id)
        .bind(&target_date)
        .fetch_optional(&self.pool)
        .await?;
        let has_target_occurrence = if let Some(json) = target_existing {
            !serde_json::from_str::<RecurringOccurrenceRecord>(&json)?
                .occurrence
                .skipped
        } else {
            rule_occurs_on(&rule, target_date_naive, &holidays)
        };
        if has_target_occurrence {
            return Ok(PostponeRecurringResultDto {
                status: "blocked_duplicate".into(),
                target_date,
                message: Some(format!(
                    "{}月{}日已有同一重复事项，无需推迟",
                    target_date_naive.month(),
                    target_date_naive.day()
                )),
                occurrence: None,
                created_task: None,
            });
        }

        let resolved = record.clone().resolve();
        record.occurrence.skipped = true;
        let is_timeline = resolved.mode == "timeline";
        let task_input = TaskInput {
            title: resolved.title.clone(),
            note: resolved.note.clone(),
            mode: if is_timeline {
                "timeline".into()
            } else {
                "flex".into()
            },
            tag_id: resolved.tag_id.clone(),
            priority: resolved.priority.clone(),
            done: false,
            date: target_date.clone(),
            start_min: resolved.start_min.unwrap_or(9 * 60 + 30),
            duration: resolved.duration,
            date_start: target_date.clone(),
            date_end: target_date.clone(),
            subtasks: resolved
                .subtasks
                .iter()
                .map(|sub| SubtaskInput {
                    id: None,
                    text: sub.text.clone(),
                    done: sub.done,
                    auto_completed_by_parent: false,
                })
                .collect(),
            changed_subtask_done_ids: None,
            clear_conflicting_subtask_schedules: false,
        };
        let now = now_rfc3339();
        let record_json = serde_json::to_string(&record)?;
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "INSERT INTO tv_recurring_occurrences (user_id, id, rule_id, occurrence_date, record_json)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (user_id, rule_id, occurrence_date)
             DO UPDATE SET record_json = EXCLUDED.record_json",
        )
        .bind(user_id)
        .bind(&record.occurrence.id)
        .bind(&input.rule_id)
        .bind(&input.occurrence_date)
        .bind(&record_json)
        .execute(&mut *tx)
        .await?;
        let created_task = Self::insert_task_tx(&mut tx, user_id, task_input, None, &now).await?;
        tx.commit().await?;
        Ok(PostponeRecurringResultDto {
            status: "postponed".into(),
            target_date,
            message: None,
            occurrence: Some(record.resolve()),
            created_task: Some(created_task),
        })
    }

    pub async fn undo_postpone_recurring_occurrence(
        &self,
        user_id: Uuid,
        input: UndoPostponeRecurringOccurrenceInput,
    ) -> AppResult<RecurringOccurrenceDto> {
        let _ = validate_date(&input.occurrence_date, "发生日期")?;
        let rule_is_active = self
            .list_recurring_rules(user_id)
            .await?
            .into_iter()
            .any(|r| r.id == input.rule_id && r.active);
        let mut tx = self.pool.begin().await?;
        let existing = sqlx::query_scalar::<_, String>(
            "SELECT record_json FROM tv_recurring_occurrences
             WHERE user_id = $1 AND rule_id = $2 AND occurrence_date = $3",
        )
        .bind(user_id)
        .bind(&input.rule_id)
        .bind(&input.occurrence_date)
        .fetch_optional(&mut *tx)
        .await?;
        let json = existing.ok_or_else(|| AppError::NotFound("找不到可撤销的重复事项记录".into()))?;
        let mut record = serde_json::from_str::<RecurringOccurrenceRecord>(&json)?;
        record.occurrence.skipped = false;
        let has_overrides =
            record.override_start_min.is_some() || record.override_duration.is_some();
        let has_subtask_progress = record.occurrence.subtasks.iter().any(|s| s.done);
        if !record.occurrence.done
            && !record.occurrence.skipped
            && (!has_overrides || !rule_is_active)
            && (!has_subtask_progress || !rule_is_active)
        {
            sqlx::query(
                "DELETE FROM tv_recurring_occurrences
                 WHERE user_id = $1 AND rule_id = $2 AND occurrence_date = $3",
            )
            .bind(user_id)
            .bind(&input.rule_id)
            .bind(&input.occurrence_date)
            .execute(&mut *tx)
            .await?;
        } else {
            sqlx::query(
                "UPDATE tv_recurring_occurrences SET record_json = $4
                 WHERE user_id = $1 AND rule_id = $2 AND occurrence_date = $3",
            )
            .bind(user_id)
            .bind(&input.rule_id)
            .bind(&input.occurrence_date)
            .bind(serde_json::to_string(&record)?)
            .execute(&mut *tx)
            .await?;
        }
        sqlx::query("DELETE FROM tv_tasks WHERE user_id = $1 AND id = $2")
            .bind(user_id)
            .bind(&input.task_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(record.resolve())
    }
}
