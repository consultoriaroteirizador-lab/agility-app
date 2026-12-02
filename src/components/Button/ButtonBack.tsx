import { router } from "expo-router";

import { measure } from "@/theme";

import { LocalIconButton } from "./LocalIconButton";

interface ButtonBackProps {
    onPress?: () => void
    disabled?: boolean
}

export function ButtonBack({ onPress, disabled }: ButtonBackProps) {

    return (
        <LocalIconButton size={measure.y18} onPress={onPress ?? router.back} disabled={disabled} iconName="backArrow" color="primary100" />
    )
}
