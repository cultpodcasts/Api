import { Env } from './Env';

export type AppContext = {
	Bindings: Env;
	Variables: {
		auth0: (payload: any) => any;
		/** Set only when an Entra writer token was accepted on this route (entraWriterAuth.ts). */
		entraWriterRole?: import("./entraWriterRoles").EntraWriterRole;
	};
};
