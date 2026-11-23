import type {
  IPlayerRepository,
  PlayerRecord,
  IRoomRepository,
  IMatchRepository,
} from '@moxy-play/shared';
import type { FastifyRequest, FastifyReply } from 'fastify';

declare module 'fastify' {
  interface FastifyInstance {
    playerRepo: IPlayerRepository;
    roomRepo: IRoomRepository;
    matchRepo: IMatchRepository;
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    requireActivePlayer: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
  interface FastifyRequest {
    player?: PlayerRecord;
  }
}
