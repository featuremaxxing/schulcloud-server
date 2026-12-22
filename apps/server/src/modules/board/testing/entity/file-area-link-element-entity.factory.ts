import { ObjectId } from '@mikro-orm/mongodb';
import { BoardNodeType, type FileAreaLinkElementProps, ROOT_PATH } from '../../domain';
import { BoardNodeEntityFactory, type PropsWithType } from './board-node-entity.factory';

export const fileAreaLinkElementEntityFactory = BoardNodeEntityFactory.define<PropsWithType<FileAreaLinkElementProps>>(
	({ sequence }) => {
		const props: PropsWithType<FileAreaLinkElementProps> = {
			id: new ObjectId().toHexString(),
			path: ROOT_PATH,
			level: 0,
			position: 0,
			children: [],
			title: `link #${sequence}`,
			createdAt: new Date(),
			updatedAt: new Date(),
			type: BoardNodeType.FILE_AREA_LINK_ELEMENT,
		};

		return props;
	}
);
