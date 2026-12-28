import { JwtPayload } from '@cfworker/jwt';

export interface Auth0JwtPayload extends JwtPayload {
    azp: string;
    /** Present on some Auth0 M2M tokens instead of / alongside azp. */
    client_id?: string;
    /** Auth0 client_credentials grant type claim. */
    gty?: string;
    scope: string;
    permissions: string[];
    /**
     * Set ONLY by Auth0Middleware when the token was accepted on the MCP audience (Api#416). For such a token the middleware
     * moves the claims into `mcpPermissions` and empties `permissions` / `scope`, so no route (admin, curate, ...) sees them;
     * only mcpReadRefusal (the MCP read routes' gate) and isSupervisedMcpPerson (Api#547) read `mcpPermissions`. The one
     * exception to the emptying: a supervised curator's discovery tool calls carry `curate` and `curate:supervised`.
     * Fail closed everywhere else.
     */
    mcpAudienceToken?: boolean;
    mcpPermissions?: string[];
}
