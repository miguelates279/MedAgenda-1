import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../db/database.service';
import * as AuthHelpers from '../auth/repo/helpers';
import * as UserReads from './repo/reads';
import * as UserWrites from './repo/writes';
import { ChangePasswordDto, CreateUserDto, UpdateProfileDto } from './dto/users.dto';
import { DATA_POLICY_HASH, DATA_POLICY_SNAPSHOT, DATA_POLICY_VERSION } from './data-policy';
import { isValidRegistrationPhone, normalizeRegistrationPhone } from './registration-validation';

@Injectable()
export class UsersService {
    constructor(private readonly db: DatabaseService){}

    async createUser(dto: CreateUserDto): Promise<void> {
        if (dto.data_consent !== true) {
            throw new BadRequestException('Debes aceptar la política de tratamiento de datos.');
        }
        if (dto.data_policy_version !== DATA_POLICY_VERSION || dto.data_policy_hash !== DATA_POLICY_HASH) {
            throw new BadRequestException({ statusCode: 400, error: 'Bad Request', code: 'DATA_POLICY_CHANGED', message: 'La política cambió. Revisa y acepta la versión actual.' });
        }
        const phone = normalizeRegistrationPhone(dto.user_phone_number);
        const surname = typeof dto.second_last_name === 'string' ? dto.second_last_name.trim() : '';
        if (!isValidRegistrationPhone(phone) || !surname) {
            throw new BadRequestException('Debes indicar un teléfono internacional válido y el segundo apellido.');
        }
        const email = dto.user_email_address.trim().toLowerCase();
        const passwordHash = await AuthHelpers.hashPassword(dto.password);
        try {
            await this.db.inTx(async tx => {
                if (await UserReads.existsByEmail(tx, email)) throw new ConflictException('Ya existe una cuenta con ese correo.');
                const userId = await UserWrites.insertUser(tx, {
                    ...dto, password: passwordHash, user_email_address: email,
                    second_name: dto.second_name ?? null, second_last_name: surname, user_phone_number: phone,
                });
                await UserWrites.insertDataConsent(tx, userId, DATA_POLICY_VERSION, DATA_POLICY_HASH, DATA_POLICY_SNAPSHOT);
            });
        } catch (error) {
            if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
                throw new ConflictException('El correo o la identificación ya están registrados.');
            }
            throw error;
        }
    }

    async getUserProfile(userId: number): Promise<UserReads.UserProfile> {
        const user = await UserReads.getUserById(this.db, userId);
        if (!user) {
            throw new NotFoundException('User not found');
        }
        return user;
    }

    async updateUserProfile(userId: number, dto: UpdateProfileDto): Promise<UserReads.UserProfile> {
        const user = await UserReads.getUserById(this.db, userId);
        if (!user) {
            throw new NotFoundException('User not found');
        }

        await UserWrites.updateUserProfile(this.db, userId, dto);

        const updatedUser = await UserReads.getUserById(this.db, userId);
        return updatedUser!;
    }

    async changePassword(userId: number, dto: ChangePasswordDto): Promise<void> {
        // Validar que las contraseñas coincidan
        if (dto.new_password !== dto.confirm_password) {
            throw new BadRequestException('New password and confirmation do not match');
        }

        // Obtener el hash actual
        const currentPasswordHash = await UserReads.getPasswordHashById(this.db, userId);
        if (!currentPasswordHash) {
            throw new NotFoundException('User not found');
        }

        // Verificar que la contraseña actual sea correcta
        const isCurrentPasswordValid = await AuthHelpers.comparePasswords(dto.current_password, currentPasswordHash);
        if (!isCurrentPasswordValid) {
            throw new BadRequestException('Current password is incorrect');
        }

        // Hashear la nueva contraseña
        const newPasswordHash = await AuthHelpers.hashPassword(dto.new_password);

        // Actualizar la contraseña
        await UserWrites.updateUserPassword(this.db, userId, newPasswordHash);
    }

}
