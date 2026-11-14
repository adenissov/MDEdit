//! The items of a context menu as the page describes them (§11.3): platform-neutral, so another
//! platform's menu can be built from the same list (TC-6).

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum MenuKind {
    #[default]
    Command,
    Check,
    Radio,
    Separator,
    Submenu,
}

impl MenuKind {
    pub fn from_name(name: &str) -> MenuKind {
        match name {
            "check" => MenuKind::Check,
            "radio" => MenuKind::Radio,
            "separator" => MenuKind::Separator,
            "submenu" => MenuKind::Submenu,
            _ => MenuKind::Command,
        }
    }
}

/// One item: `id` is the command the page runs when it is chosen; `label` is already in the UI
/// language (the page takes it from the strings file); a sub-menu has `children`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct MenuItemSpec {
    pub id: String,
    pub label: String,
    pub kind: MenuKind,
    pub enabled: bool,
    pub checked: bool,
    pub children: Vec<MenuItemSpec>,
}
