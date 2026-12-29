"""The self-hosted server's endpoints that the hosted edition does without, each with the reason."""

PASSWORDS = "People sign in with Google: there are no passwords"
SETUP = "Registering an organisation takes the place of the setup code"
UPLOAD_KEYS = "No unattended uploads at first"

LEFT_OUT = {
    "POST /api/auth/register": PASSWORDS,
    "POST /api/auth/login": PASSWORDS,
    "POST /api/users/{user_id}/reset-password": PASSWORDS,
    "POST /api/users/me/change-password": PASSWORDS,
    "GET /api/setup": SETUP,
    "POST /api/setup": SETUP,
    "GET /api/upload-keys": UPLOAD_KEYS,
    "POST /api/upload-keys": UPLOAD_KEYS,
    "GET /api/upload-keys/me": UPLOAD_KEYS,
    "DELETE /api/upload-keys/{key_id}": UPLOAD_KEYS,
}

# Where the self-hosted server checks access inside the route, not by require_access.
ACCESS = {
    # there an upload key may do it too; here only a person who may edit tickets
    "POST /api/tickets/upload": [["tickets", "edit"]],
}

# Everything that answers without a sign-in. The generator stops at any other.
PUBLIC = frozenset({
    "GET /api/health",
    "GET /api/service-use",  # the hosted edition's own: shares of its ceilings
    "GET /api/profile",
    "GET /api/profile/logo",
    "POST /api/intake",
})
