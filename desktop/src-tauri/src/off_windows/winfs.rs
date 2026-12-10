//! Off Windows: the commit's replace is not built yet. A staged write is refused at its commit, and
//! the destination is left as it was.

use crate::errors::{FsError, FsResult};
use std::path::Path;

// port leg 2: `std::fs::rename` beside the destination, after the staged file takes the
// destination's mode, the file and its folder synced; `EACCES` said as the folder's refusal and
// `EPERM` as a sticky folder or an immutable flag. Until then: refused, nothing replaced.
pub fn replace(_staging: &Path, _dest: &Path) -> FsResult<()> {
    Err(FsError::not_allowed("Saving a file is not on this system yet."))
}
