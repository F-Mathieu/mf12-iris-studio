//! Lecture du Calendrier macOS (EventKit) : calendriers synchronisés avec l'iPhone (iCloud, Google, Exchange…).
//! Lecture seule. L'autorisation est demandée une fois par macOS (Réglages Système → Confidentialité → Calendriers).
//! Hors macOS : les commandes répondent « unsupported » / listes vides.

use serde::Serialize;

#[derive(Serialize, Clone)]
pub struct CalendarInfo {
    pub id: String,
    pub title: String,
    pub source: String,
}

#[derive(Serialize, Clone)]
pub struct CalendarEvent {
    /// eventIdentifier (shared by the occurrences of a recurring event: combined with `start` for those).
    pub id: String,
    pub calendar_id: String,
    pub calendar: String,
    pub title: String,
    /// Seconds since 1970 (UTC).
    pub start: f64,
    pub end: f64,
    pub all_day: bool,
    pub location: Option<String>,
    pub notes: Option<String>,
    pub recurring: bool,
}

#[cfg(target_os = "macos")]
mod imp {
    use super::*;
    use block2::RcBlock;
    use objc2::runtime::{Bool, NSObjectProtocol};
    use objc2::{sel, AllocAnyThread};
    use objc2_event_kit::{EKAuthorizationStatus, EKCalendar, EKEntityType, EKEventStore};
    use objc2_foundation::{NSArray, NSDate, NSError};
    use std::sync::mpsc;
    use std::time::Duration;

    pub fn status() -> String {
        let s = unsafe { EKEventStore::authorizationStatusForEntityType(EKEntityType::Event) };
        match s {
            EKAuthorizationStatus::NotDetermined => "notDetermined",
            EKAuthorizationStatus::Restricted => "restricted",
            EKAuthorizationStatus::Denied => "denied",
            EKAuthorizationStatus::FullAccess => "full",
            EKAuthorizationStatus::WriteOnly => "writeOnly",
            _ => "unknown",
        }
        .to_string()
    }

    fn store() -> objc2::rc::Retained<EKEventStore> {
        unsafe { EKEventStore::init(EKEventStore::alloc()) }
    }

    /// Asks macOS for full read access (dialog shown once). Blocks until the user answers (2 min max).
    pub fn request() -> Result<bool, String> {
        if status() == "full" {
            return Ok(true);
        }
        let st = store();
        let (tx, rx) = mpsc::channel::<bool>();
        let block = RcBlock::new(move |granted: Bool, _err: *mut NSError| {
            let _ = tx.send(granted.as_bool());
        });
        unsafe {
            // macOS 14+: requestFullAccessToEvents…, before: requestAccessToEntityType…
            if st.respondsToSelector(sel!(requestFullAccessToEventsWithCompletion:)) {
                st.requestFullAccessToEventsWithCompletion(RcBlock::as_ptr(&block));
            } else {
                #[allow(deprecated)]
                st.requestAccessToEntityType_completion(EKEntityType::Event, RcBlock::as_ptr(&block));
            }
        }
        rx.recv_timeout(Duration::from_secs(120)).map_err(|_| "Pas de réponse à la demande d’accès au Calendrier.".to_string())
    }

    fn calendars_of(st: &EKEventStore) -> objc2::rc::Retained<NSArray<EKCalendar>> {
        unsafe { st.calendarsForEntityType(EKEntityType::Event) }
    }

    pub fn calendars() -> Result<Vec<CalendarInfo>, String> {
        if status() != "full" {
            return Err("Accès au Calendrier non autorisé.".into());
        }
        let st = store();
        let mut out = Vec::new();
        for c in calendars_of(&st).iter() {
            unsafe {
                out.push(CalendarInfo {
                    id: c.calendarIdentifier().to_string(),
                    title: c.title().to_string(),
                    source: c.source().map(|s| s.title().to_string()).unwrap_or_default(),
                });
            }
        }
        Ok(out)
    }

    pub fn events(from: f64, to: f64, ids: Vec<String>) -> Result<Vec<CalendarEvent>, String> {
        if status() != "full" {
            return Err("Accès au Calendrier non autorisé.".into());
        }
        let st = store();
        let all = calendars_of(&st);
        let chosen: Vec<objc2::rc::Retained<EKCalendar>> =
            all.iter().filter(|c| ids.is_empty() || ids.contains(&unsafe { c.calendarIdentifier() }.to_string())).collect();
        if chosen.is_empty() {
            return Ok(vec![]);
        }
        let arr = NSArray::from_retained_slice(&chosen);
        let mut out = Vec::new();
        // EventKit limits a query to 4 years: query by slices of one year
        let year = 365.0 * 86400.0;
        let mut a = from;
        while a < to {
            let b = (a + year).min(to);
            unsafe {
                let start = NSDate::dateWithTimeIntervalSince1970(a);
                let end = NSDate::dateWithTimeIntervalSince1970(b);
                let pred = st.predicateForEventsWithStartDate_endDate_calendars(&start, &end, Some(&arr));
                for e in st.eventsMatchingPredicate(&pred).iter() {
                    let s = e.startDate().timeIntervalSince1970();
                    if s < a || s >= b {
                        continue; // events spanning two slices: kept once
                    }
                    let cal = e.calendar();
                    out.push(CalendarEvent {
                        id: e.eventIdentifier().map(|x| x.to_string()).unwrap_or_default(),
                        calendar_id: cal.as_ref().map(|c| c.calendarIdentifier().to_string()).unwrap_or_default(),
                        calendar: cal.as_ref().map(|c| c.title().to_string()).unwrap_or_default(),
                        title: e.title().to_string(),
                        start: s,
                        end: e.endDate().timeIntervalSince1970(),
                        all_day: e.isAllDay(),
                        location: e.location().map(|x| x.to_string()).filter(|x| !x.is_empty()),
                        notes: e.notes().map(|x| x.to_string()).filter(|x| !x.is_empty()),
                        recurring: e.hasRecurrenceRules(),
                    });
                }
            }
            a = b;
        }
        Ok(out)
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    use super::*;
    pub fn status() -> String { "unsupported".into() }
    pub fn request() -> Result<bool, String> { Ok(false) }
    pub fn calendars() -> Result<Vec<CalendarInfo>, String> { Ok(vec![]) }
    pub fn events(_from: f64, _to: f64, _ids: Vec<String>) -> Result<Vec<CalendarEvent>, String> { Ok(vec![]) }
}

// async: run off the main thread (the permission dialog needs it free)
#[tauri::command]
pub async fn calendar_status() -> String {
    imp::status()
}
#[tauri::command]
pub async fn calendar_request() -> Result<bool, String> {
    imp::request()
}
#[tauri::command]
pub async fn calendar_list() -> Result<Vec<CalendarInfo>, String> {
    imp::calendars()
}
#[tauri::command]
pub async fn calendar_events(from: f64, to: f64, ids: Vec<String>) -> Result<Vec<CalendarEvent>, String> {
    imp::events(from, to, ids)
}
