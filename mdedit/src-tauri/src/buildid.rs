// The build's identity (requirement UI-9, CR-001): Help > About shows the version and the short ID
// of the commit the build was made from, with "+" when the files built differ from that commit, and
// "unknown" when git could not tell. Shared by the build script (which asks git, or takes the ID the
// build scripts computed, `MDEDIT_COMMIT`) and the app (which shows it). Nothing else of the build
// computer goes into the exe: no path, account, machine name or time.

/// The label for a commit: `1a2b3c4`, `1a2b3c4+` with uncommitted changes, `unknown` without one.
pub fn label(commit: Option<&str>, dirty: bool) -> String {
    match commit.map(str::trim) {
        Some(c) if is_hash(c) => format!("{}{}", c.to_ascii_lowercase(), if dirty { "+" } else { "" }),
        _ => "unknown".into(),
    }
}

/// A short commit ID as git prints it: 7 to 40 hexadecimal digits.
fn is_hash(s: &str) -> bool {
    (7..=40).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Whether a value handed in through `MDEDIT_COMMIT` is a label (so nothing else can be smuggled in).
pub fn valid(s: &str) -> bool {
    s == "unknown" || is_hash(s.strip_suffix('+').unwrap_or(s))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_clean_build_names_its_commit_a_changed_one_adds_a_plus_and_without_git_it_is_unknown() {
        assert_eq!(label(Some("1a2b3c4\n"), false), "1a2b3c4");
        assert_eq!(label(Some("1A2B3C4"), true), "1a2b3c4+");
        assert_eq!(label(None, false), "unknown");
        assert_eq!(label(None, true), "unknown");
        assert_eq!(label(Some(""), false), "unknown");
        assert_eq!(label(Some("fatal: not a git repository"), false), "unknown");
    }

    #[test]
    fn only_a_label_passes_through_the_environment() {
        assert!(valid("1a2b3c4") && valid("1a2b3c4+") && valid("unknown"));
        assert!(!valid("C:\\Users\\x") && !valid("1a2b3c4 ") && !valid("1a2b3c4++") && !valid("12345") && !valid(""));
    }

    #[test]
    fn the_app_was_built_with_a_label() {
        assert!(valid(env!("MDEDIT_COMMIT")), "{}", env!("MDEDIT_COMMIT"));
    }
}
