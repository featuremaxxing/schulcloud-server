import { FilesStorageClientAdapterService } from '@infra/files-storage-amqp-client';
import { LegacyLogger } from '@infra/logger';
import { Injectable } from '@nestjs/common';
import { EntityId } from '@shared/domain/types';
import { BoardNodeRepo } from '../repo';

/**
 * Links on cards remember the file area of their target. When a folder or file moves to another
 * file area, the links follow it. Who may open the target is still checked on every read.
 */
@Injectable()
export class FileAreaLinkService {
	constructor(
		private readonly boardNodeRepo: BoardNodeRepo,
		private readonly filesStorageClientAdapterService: FilesStorageClientAdapterService,
		private readonly logger: LegacyLogger
	) {}

	public async followFile(fileId: EntityId, toFileAreaId: EntityId): Promise<void> {
		await this.boardNodeRepo.updateFileAreaLinks([fileId], toFileAreaId);
	}

	// folderIds: the moved folder and all folders below it
	public async followFolders(folderIds: EntityId[], fromFileAreaId: EntityId, toFileAreaId: EntityId): Promise<void> {
		await this.boardNodeRepo.updateFileAreaLinks(folderIds, toFileAreaId);

		const linkedFileIds = await this.boardNodeRepo.findLinkedFileIds(fromFileAreaId);
		const movedFileIds = await this.findFilesInFolders(linkedFileIds, folderIds);
		await this.boardNodeRepo.updateFileAreaLinks(movedFileIds, toFileAreaId);
	}

	// Only the file storage knows the folder of a file, so it is asked only if there are links to files at all.
	private async findFilesInFolders(fileIds: EntityId[], folderIds: EntityId[]): Promise<EntityId[]> {
		const missing = new Set(fileIds);
		const found: EntityId[] = [];

		try {
			for (const folderId of folderIds) {
				if (missing.size === 0) {
					break;
				}
				// one after the other: a large folder tree must not flood the message queue

				const files = await this.filesStorageClientAdapterService.listFilesOfParent(folderId);
				found.push(...files.map(({ id }) => id).filter((id) => missing.delete(id)));
			}
		} catch (error) {
			// the folder has already moved: the links still open the files, only their location is outdated
			this.logger.warn(
				`could not look up linked files of moved folders: ${(error as Error).message}`,
				FileAreaLinkService.name
			);
		}

		return found;
	}
}
