import { Action, AuthorizationService } from '@modules/authorization';
import { RoomService } from '@modules/room';
import { RoomMembershipService } from '@modules/room-membership';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { throwForbiddenIfFalse } from '@shared/common/utils';
import { Permission } from '@shared/domain/interface';
import { EntityId } from '@shared/domain/types';
import { BoardNodeRule, BoardOperation } from '../authorisation/board-node.rule';
import { BOARD_CONFIG_TOKEN, BoardConfig } from '../board.config';
import {
	AnyBoardNode,
	BoardExternalReferenceType,
	BoardLayout,
	BoardNodeFactory,
	ColumnBoard,
	FileAreaFolder,
	isColumnBoard,
	isFileAreaFolder,
} from '../domain';
import {
	BoardNodeAuthorizableService,
	BoardNodeService,
	ColumnBoardService,
	FileAreaLinkService,
	FileAreaNotifier,
} from '../service';
import { sanitizeName } from '../webdav/webdav-names';

@Injectable()
export class FileAreaUc {
	constructor(
		private readonly authorizationService: AuthorizationService,
		private readonly boardNodeAuthorizableService: BoardNodeAuthorizableService,
		private readonly boardNodeRule: BoardNodeRule,
		private readonly boardNodeService: BoardNodeService,
		private readonly boardNodeFactory: BoardNodeFactory,
		private readonly fileAreaNotifier: FileAreaNotifier,
		private readonly fileAreaLinkService: FileAreaLinkService,
		private readonly columnBoardService: ColumnBoardService,
		private readonly roomService: RoomService,
		private readonly roomMembershipService: RoomMembershipService,
		@Inject(BOARD_CONFIG_TOKEN) private readonly config: BoardConfig
	) {}

	// the file areas of a room the user can read, e.g. to pick a link target
	public async listFileAreasOfRoom(userId: EntityId, roomId: EntityId): Promise<ColumnBoard[]> {
		const boards = await this.columnBoardService.findByExternalReference(
			{ type: BoardExternalReferenceType.Room, id: roomId },
			0
		);
		const fileAreas = boards.filter((board) => board.isFileArea());
		if (fileAreas.length === 0) {
			return [];
		}

		const user = await this.authorizationService.getUserWithPermissions(userId);
		const authorizables = await this.boardNodeAuthorizableService.getBoardAuthorizables(fileAreas);

		return authorizables
			.filter((authorizable) => this.boardNodeRule.can('findBoard', user, authorizable))
			.map((authorizable) => authorizable.boardNode as ColumnBoard)
			.sort((a, b) => a.title.localeCompare(b.title));
	}

	public async listFolders(
		userId: EntityId,
		boardId: EntityId
	): Promise<{
		board: ColumnBoard;
		folders: FileAreaFolder[];
		allowedOperations: Record<BoardOperation, boolean>;
	}> {
		const board = await this.findFileArea(boardId);
		const user = await this.authorizationService.getUserWithPermissions(userId);
		const boardNodeAuthorizable = await this.boardNodeAuthorizableService.getBoardAuthorizable(board);

		throwForbiddenIfFalse(this.boardNodeRule.can('findBoard', user, boardNodeAuthorizable));

		const folders = this.collectFolders(board);
		const allowedOperations = this.boardNodeRule.listAllowedOperations(user, boardNodeAuthorizable);

		return { board, folders, allowedOperations };
	}

	// Like creating it in the web app: the new file area is a draft until it is published there.
	public async createFileArea(userId: EntityId, roomId: EntityId, title: string): Promise<ColumnBoard> {
		if (!this.config.featureBoardFileAreaEnabled) {
			throw new BadRequestException('File areas are not enabled');
		}

		const user = await this.authorizationService.getUserWithPermissions(userId);
		const roomAuthorizable = await this.roomMembershipService.getRoomAuthorizable(roomId);
		this.authorizationService.checkPermission(user, roomAuthorizable, {
			action: Action.write,
			requiredPermissions: [Permission.ROOM_EDIT_CONTENT],
		});

		const board = this.boardNodeFactory.buildColumnBoard({
			context: { type: BoardExternalReferenceType.Room, id: roomId },
			title,
			layout: BoardLayout.FILES,
		});
		await this.boardNodeService.addRoot(board);

		return board;
	}

	public async renameFileArea(userId: EntityId, boardId: EntityId, title: string): Promise<ColumnBoard> {
		const board = await this.findFileArea(boardId);
		await this.checkPermission(userId, board, 'updateBoardTitle');

		await this.boardNodeService.updateTitle(board, title);

		return board;
	}

	public async createFolder(userId: EntityId, parentId: EntityId, title: string): Promise<FileAreaFolder> {
		const parent = await this.findContainer(parentId);
		await this.checkPermission(userId, parent, 'createElement');

		const folder = this.boardNodeFactory.buildFileAreaFolder(this.uniqueTitle(parent, title));
		await this.boardNodeService.addToParent(parent, folder);
		this.fileAreaNotifier.foldersChanged(parent.rootId, [parent.id]);

		return folder;
	}

	public async renameFolder(userId: EntityId, folderId: EntityId, title: string): Promise<FileAreaFolder> {
		const folder = await this.findFolder(folderId);
		await this.checkPermission(userId, folder, 'updateElement');

		const parent = await this.findContainer(folder.parentId);
		await this.boardNodeService.updateTitle(folder, this.uniqueTitle(parent, title, folder));
		this.fileAreaNotifier.foldersChanged(folder.rootId, [parent.id]);

		return folder;
	}

	public async moveFolder(userId: EntityId, folderId: EntityId, toParentId: EntityId): Promise<FileAreaFolder> {
		const folder = await this.findFolder(folderId);
		const toParent = await this.findContainer(toParentId);

		// a folder must not end up inside itself or one of its own descendants
		if (toParent.id === folder.id || toParent.path.includes(folder.id)) {
			throw new BadRequestException('A folder cannot be moved into itself');
		}

		await this.checkPermission(userId, folder, 'moveElement');

		const fromBoardId = folder.rootId;
		const isOtherFileArea = toParent.rootId !== fromBoardId;
		if (isOtherFileArea) {
			await this.checkPermission(userId, toParent, 'createElement');
			await this.checkSameStorageLocation(fromBoardId, toParent.rootId);
		}

		const fromParent = await this.findContainer(folder.parentId);
		if (fromParent.id !== toParent.id) {
			folder.title = this.uniqueTitle(toParent, folder.title, folder);
			await this.boardNodeService.move(folder, toParent);
			await this.boardNodeService.save(folder);

			if (isOtherFileArea) {
				const movedFolderIds = [folder, ...this.collectFolders(folder)].map(({ id }) => id);
				await this.fileAreaLinkService.followFolders(movedFolderIds, fromBoardId, toParent.rootId);
				this.fileAreaNotifier.foldersChanged(fromBoardId, [fromParent.id]);
				this.fileAreaNotifier.foldersChanged(toParent.rootId, [toParent.id]);
			} else {
				this.fileAreaNotifier.foldersChanged(fromBoardId, [fromParent.id, toParent.id]);
			}
		}

		return folder;
	}

	public async deleteFolder(userId: EntityId, folderId: EntityId): Promise<{ boardId: EntityId; parentId: EntityId }> {
		const folder = await this.findFolder(folderId);
		await this.checkPermission(userId, folder, 'deleteElement');

		const result = { boardId: folder.rootId, parentId: folder.parentId as EntityId };
		await this.boardNodeService.delete(folder);
		this.fileAreaNotifier.foldersChanged(result.boardId, [result.parentId]);

		return result;
	}

	// Files are uploaded, renamed, moved and deleted directly in the file storage, so the client
	// reports them here once they are done.
	public async notifyFilesChanged(userId: EntityId, boardId: EntityId, parentIds: EntityId[]): Promise<void> {
		const board = await this.findFileArea(boardId);
		await this.checkPermission(userId, board, 'createFileElement');

		const parents = await this.boardNodeService.findByIds(parentIds, 0);
		const uniqueIds = new Set(parentIds);
		if (parents.length !== uniqueIds.size || !parents.every((parent) => parent.rootId === board.id)) {
			throw new BadRequestException('The parents must belong to this file area');
		}

		this.fileAreaNotifier.filesChanged(board.id, parentIds);
	}

	private async findFileArea(boardId: EntityId): Promise<ColumnBoard> {
		const board = await this.boardNodeService.findByClassAndId(ColumnBoard, boardId);
		if (!board.isFileArea()) {
			throw new NotFoundException('The board is not a file area');
		}

		return board;
	}

	// The files of a folder stay where they are in the file storage, which is the school of the room.
	private async checkSameStorageLocation(fromBoardId: EntityId, toBoardId: EntityId): Promise<void> {
		const [from, to] = await Promise.all([this.findFileArea(fromBoardId), this.findFileArea(toBoardId)]);
		if (from.context.id === to.context.id) {
			return;
		}

		const [fromRoom, toRoom] = await Promise.all([
			this.roomService.getSingleRoom(from.context.id),
			this.roomService.getSingleRoom(to.context.id),
		]);
		if (fromRoom.schoolId !== toRoom.schoolId) {
			throw new BadRequestException('Folders cannot be moved to a room of another school');
		}
	}

	private async findFolder(folderId: EntityId): Promise<FileAreaFolder> {
		const folder = await this.boardNodeService.findByClassAndId(FileAreaFolder, folderId);
		if (!folder.parentId) {
			throw new NotFoundException('Folder has no parent');
		}

		return folder;
	}

	// the parent of a folder is either the file area board or another folder
	private async findContainer(id: EntityId | undefined): Promise<ColumnBoard | FileAreaFolder> {
		if (!id) {
			throw new NotFoundException('Parent not found');
		}
		const node = await this.boardNodeService.findById(id);
		if (isFileAreaFolder(node) || (isColumnBoard(node) && node.isFileArea())) {
			return node;
		}

		throw new BadRequestException('The parent must be a file area or a folder of a file area');
	}

	private async checkPermission(userId: EntityId, node: AnyBoardNode, operation: BoardOperation): Promise<void> {
		const user = await this.authorizationService.getUserWithPermissions(userId);
		const boardNodeAuthorizable = await this.boardNodeAuthorizableService.getBoardAuthorizable(node);

		throwForbiddenIfFalse(this.boardNodeRule.can(operation, user, boardNodeAuthorizable));
	}

	private collectFolders(node: AnyBoardNode): FileAreaFolder[] {
		return node.children.flatMap((child) => (isFileAreaFolder(child) ? [child, ...this.collectFolders(child)] : []));
	}

	// folder names become file system names in the WebDAV drive, so keep them valid and unique among siblings
	private uniqueTitle(parent: AnyBoardNode, title: string, except?: FileAreaFolder): string {
		const taken = new Set(
			parent.children
				.filter((child): child is FileAreaFolder => isFileAreaFolder(child) && child.id !== except?.id)
				.map((child) => child.title.toLowerCase())
		);
		const base = sanitizeName(title, 'Ordner');

		let name = base;
		for (let counter = 2; taken.has(name.toLowerCase()); counter += 1) {
			name = `${base} (${counter})`;
		}

		return name;
	}
}
