//! What the desktop shell shows outside the web view (the menus, the tray,
//! the file dialogs, the dialogs of a launch that cannot go on), in the
//! user's language. The code holds the English; the renderer sends what each
//! reads as in the language in use (its catalog's `native.desktop`, by the
//! English text: [`super::notices::ShellTexts::native`]). They are kept beside
//! the settings, because a launch builds its menus, and may end in a dialog,
//! before the renderer runs.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub type NativeTexts = BTreeMap<String, String>;

const FILE: &str = "native-texts.json";

static TEXTS: Mutex<NativeTexts> = Mutex::new(BTreeMap::new());

type Retitle = Box<dyn Fn() + Send>;
static SHOWN: Mutex<Vec<Retitle>> = Mutex::new(Vec::new());

/// `english` as it reads in the user's language; itself where there is no
/// translation yet.
pub fn say(english: &str) -> String {
    let texts = TEXTS.lock().unwrap_or_else(|e| e.into_inner());
    texts
        .get(english)
        .map_or(english, String::as_str)
        .to_owned()
}

/// Runs `retitle` whenever the words change: what is on screen already.
pub fn follow(retitle: impl Fn() + Send + 'static) {
    SHOWN
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .push(Box::new(retitle));
}

fn path(root: &Path) -> PathBuf {
    root.join(FILE)
}

/// The words the last run kept in `root`, before anything is shown.
pub fn load(root: &Path) {
    if let Some(texts) = read(root) {
        *TEXTS.lock().unwrap_or_else(|e| e.into_inner()) = texts;
    }
}

fn read(root: &Path) -> Option<NativeTexts> {
    serde_json::from_str(&std::fs::read_to_string(path(root)).ok()?).ok()
}

/// Takes the renderer's words: retitles what is shown and keeps them for the
/// next launch. A file that cannot be written costs only that.
pub fn set(root: &Path, texts: NativeTexts) {
    {
        let mut held = TEXTS.lock().unwrap_or_else(|e| e.into_inner());
        if *held == texts {
            return;
        }
        *held = texts.clone();
    }
    for retitle in SHOWN.lock().unwrap_or_else(|e| e.into_inner()).iter() {
        retitle();
    }
    let kept = serde_json::to_string(&texts)
        .map_err(std::io::Error::from)
        .and_then(|json| {
            let tmp = root.join(format!("{FILE}.tmp"));
            std::fs::write(&tmp, json)?;
            std::fs::rename(&tmp, path(root))
        });
    if let Err(e) = kept {
        eprintln!("dw-app: cannot save {FILE}: {e}");
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::*;

    // One test: the words are the process's.
    #[test]
    fn words_are_said_followed_and_kept_for_the_next_launch() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(say("Test menu"), "Test menu");
        load(dir.path());
        let told = Arc::new(AtomicUsize::new(0));
        let count = told.clone();
        follow(move || {
            count.fetch_add(1, Ordering::Relaxed);
        });
        let german = NativeTexts::from([("Test menu".into(), "Testmenü".into())]);
        set(dir.path(), german.clone());
        set(dir.path(), german.clone());
        assert_eq!(say("Test menu"), "Testmenü");
        assert_eq!(say("Not translated"), "Not translated");
        assert_eq!(told.load(Ordering::Relaxed), 1);
        assert_eq!(read(dir.path()), Some(german));

        std::fs::write(path(dir.path()), "{").unwrap();
        assert_eq!(read(dir.path()), None);
        set(dir.path(), NativeTexts::new());
        assert_eq!(say("Test menu"), "Test menu");
    }
}
